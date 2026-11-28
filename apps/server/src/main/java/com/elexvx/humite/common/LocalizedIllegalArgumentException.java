package com.elexvx.humite.common;

public class LocalizedIllegalArgumentException extends IllegalArgumentException implements LocalizedMessageException {
    private final String messageKey;
    private final Object[] messageArgs;

    public LocalizedIllegalArgumentException(HumiteMessages messages, String messageKey, Object... args) {
        super(resolveMessages(messages).get(messageKey, args));
        this.messageKey = messageKey;
        this.messageArgs = args == null ? new Object[0] : args.clone();
    }

    public LocalizedIllegalArgumentException(
            HumiteMessages messages,
            String messageKey,
            Throwable cause,
            Object... args) {
        super(resolveMessages(messages).get(messageKey, args), cause);
        this.messageKey = messageKey;
        this.messageArgs = args == null ? new Object[0] : args.clone();
    }

    @Override
    public String messageKey() {
        return messageKey;
    }

    @Override
    public Object[] messageArgs() {
        return messageArgs.clone();
    }

    private static HumiteMessages resolveMessages(HumiteMessages messages) {
        return messages == null ? HumiteMessages.defaultInstance() : messages;
    }
}
