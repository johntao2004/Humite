import net from 'node:net';

function decodeQuotedPrintable(input) {
  const unfolded = input.replace(/=\r?\n/g, '');
  const chunks = [];
  let literalStart = 0;
  for (let i = 0; i < unfolded.length; i += 1) {
    if (
      unfolded[i] === '=' &&
      i + 2 < unfolded.length &&
      /^[0-9A-Fa-f]{2}$/.test(unfolded.slice(i + 1, i + 3))
    ) {
      if (i > literalStart) {
        chunks.push(Buffer.from(unfolded.slice(literalStart, i), 'utf8'));
      }
      chunks.push(Buffer.from([Number.parseInt(unfolded.slice(i + 1, i + 3), 16)]));
      i += 2;
      literalStart = i + 1;
    }
  }
  if (literalStart < unfolded.length) {
    chunks.push(Buffer.from(unfolded.slice(literalStart), 'utf8'));
  }
  return Buffer.concat(chunks).toString('utf8');
}

function extractSmtpAddress(rawArg) {
  const trimmed = rawArg.trim();
  const angleMatch = /^<([^>]*)>/.exec(trimmed);
  if (angleMatch) {
    return angleMatch[1].trim();
  }
  const firstToken = trimmed.split(/\s+/)[0] || '';
  return firstToken.replace(/^<|>$/g, '').trim();
}

function parseMimeEntity(rawHeaders, rawBody) {
  const headers = {};
  const unfolded = rawHeaders.replace(/\r?\n[ \t]+/g, ' ');
  for (const line of unfolded.split(/\r?\n/)) {
    const colon = line.indexOf(':');
    if (colon > 0) {
      const name = line.slice(0, colon).trim().toLowerCase();
      const value = line.slice(colon + 1).trim();
      headers[name] = value;
    }
  }

  const contentType = headers['content-type'] || 'text/plain';
  const boundaryMatch = /boundary="?([^";\r\n]+)"?/i.exec(contentType);
  if (boundaryMatch) {
    const boundary = boundaryMatch[1];
    const sections = rawBody.split(`--${boundary}`);
    const parts = [];
    for (const section of sections.slice(1)) {
      if (section.startsWith('--')) break;
      const trimmed = section.replace(/^\r?\n/, '');
      const sepIdx = trimmed.search(/\r?\n\r?\n/);
      if (sepIdx < 0) continue;
      const partHeaders = trimmed.slice(0, sepIdx);
      const partBody = trimmed.slice(sepIdx).replace(/^\r?\n\r?\n/, '').replace(/\r?\n$/, '');
      parts.push(parseMimeEntity(partHeaders, partBody));
    }
    return {
      headers,
      text: parts.map((p) => p.text).filter(Boolean).join('\n'),
      parts,
    };
  }

  const cte = (headers['content-transfer-encoding'] || '').toLowerCase();
  let text = rawBody;
  if (cte === 'base64') {
    text = Buffer.from(rawBody.replace(/\s+/g, ''), 'base64').toString('utf8');
  } else if (cte === 'quoted-printable') {
    text = decodeQuotedPrintable(rawBody);
  }
  return { headers, text, parts: [] };
}

export function parseRawEmail(raw) {
  const sep = raw.search(/\r?\n\r?\n/);
  if (sep < 0) {
    return { headers: {}, text: raw, raw };
  }
  const rawHeaders = raw.slice(0, sep);
  const rawBody = raw.slice(sep).replace(/^\r?\n\r?\n/, '');
  const parsed = parseMimeEntity(rawHeaders, rawBody);
  return {
    headers: parsed.headers,
    subject: parsed.headers.subject || '',
    from: parsed.headers.from || '',
    to: parsed.headers.to || '',
    text: parsed.text,
    raw,
  };
}

export function extractRecoveryToken(message, purpose) {
  const haystack = `${message?.text || ''}\n${message?.raw || ''}`;
  const pattern = purpose
    ? new RegExp(`/recover#${purpose}=([A-Za-z0-9_-]{43})`)
    : /\/recover#(?:bind|reset)=([A-Za-z0-9_-]{43})/;
  const match = pattern.exec(haystack);
  return match ? match[1] : null;
}

export class MockSmtpServer {
  constructor() {
    this.server = null;
    this.port = 0;
    this.messages = [];
    this.waiters = [];
  }

  async start(host = '127.0.0.1', port = 0) {
    if (this.server) return this.port;
    this.server = net.createServer((socket) => this.#handleConnection(socket));
    await new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(port, host, () => {
        const addr = this.server.address();
        this.port = typeof addr === 'object' && addr ? addr.port : 0;
        resolve();
      });
    });
    return this.port;
  }

  async stop() {
    if (!this.server) return;
    const srv = this.server;
    this.server = null;
    await new Promise((resolve) => srv.close(() => resolve()));
  }

  clear() {
    this.messages.length = 0;
  }

  async waitForMessage(predicate = () => true, { timeoutMs = 10_000 } = {}) {
    const existing = this.messages.find(predicate);
    if (existing) return existing;

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.waiters.indexOf(entry);
        if (idx >= 0) this.waiters.splice(idx, 1);
        reject(new Error(`Timed out after ${timeoutMs}ms waiting for mock SMTP message (received ${this.messages.length})`));
      }, timeoutMs);

      const entry = {
        predicate,
        resolve: (msg) => {
          clearTimeout(timer);
          resolve(msg);
        },
      };
      this.waiters.push(entry);
    });
  }

  #recordMessage(msg) {
    this.messages.push(msg);
    for (let i = this.waiters.length - 1; i >= 0; i -= 1) {
      const waiter = this.waiters[i];
      if (waiter.predicate(msg)) {
        this.waiters.splice(i, 1);
        waiter.resolve(msg);
      }
    }
  }

  #handleConnection(socket) {
    let buffer = '';
    let inData = false;
    let dataLines = [];
    let mailFrom = '';
    let rcptTo = [];

    const write = (line) => {
      if (!socket.destroyed) {
        socket.write(`${line}\r\n`);
      }
    };

    write('220 127.0.0.1 Humite Mock SMTP Service Ready');

    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      while (true) {
        const idx = buffer.indexOf('\n');
        if (idx < 0) break;
        const line = buffer.slice(0, idx).replace(/\r$/, '');
        buffer = buffer.slice(idx + 1);

        if (inData) {
          if (line === '.') {
            inData = false;
            const raw = dataLines.join('\r\n');
            const parsed = parseRawEmail(raw);
            this.#recordMessage({
              id: this.messages.length + 1,
              receivedAt: new Date().toISOString(),
              mailFrom,
              rcptTo: [...rcptTo],
              ...parsed,
            });
            dataLines = [];
            write('250 2.0.0 Ok: queued');
          } else {
            dataLines.push(line.startsWith('..') ? line.slice(1) : line);
          }
          continue;
        }

        const upper = line.toUpperCase();
        if (upper.startsWith('EHLO')) {
          write('250-127.0.0.1 Hello');
          write('250-SIZE 10485760');
          write('250 8BITMIME');
        } else if (upper.startsWith('HELO')) {
          write('250 127.0.0.1 Hello');
        } else if (upper.startsWith('MAIL FROM:')) {
          mailFrom = extractSmtpAddress(line.slice(10));
          rcptTo = [];
          write('250 2.1.0 Ok');
        } else if (upper.startsWith('RCPT TO:')) {
          rcptTo.push(extractSmtpAddress(line.slice(8)));
          write('250 2.1.5 Ok');
        } else if (upper === 'DATA') {
          inData = true;
          dataLines = [];
          write('354 End data with <CR><LF>.<CR><LF>');
        } else if (upper === 'RSET') {
          mailFrom = '';
          rcptTo = [];
          dataLines = [];
          inData = false;
          write('250 2.0.0 Ok');
        } else if (upper === 'NOOP') {
          write('250 2.0.0 Ok');
        } else if (upper === 'QUIT') {
          write('221 2.0.0 Bye');
          socket.end();
        } else {
          write('502 5.5.1 Command not implemented');
        }
      }
    });

    socket.on('error', () => {
      // Ignore client socket teardown errors.
    });
  }
}
