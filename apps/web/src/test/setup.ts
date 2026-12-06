// 提供确定性的浏览器 API 替身供 jsdom 使用；模拟观察器不代表真实布局、剪贴板或媒体查询能力。
// Provides deterministic browser API doubles for jsdom, not proof of real layout, clipboard or media-query behavior.
import "@testing-library/jest-dom/vitest";
import { configure } from "@testing-library/react";
import { afterAll, vi } from "vitest";

// Prevent dangling UI delay timers (e.g. Ant Design @rc-component/util useDelayState)
// from firing after jsdom tears down globalThis.window at the end of a test file.
const nativeSetTimeout = globalThis.setTimeout.bind(globalThis);
const nativeClearTimeout = globalThis.clearTimeout.bind(globalThis);
const activeTimeouts = new Set<ReturnType<typeof setTimeout>>();

const trackedSetTimeout = Object.assign(
  ((handler: TimerHandler, timeout?: number, ...args: unknown[]) => {
    const handle = nativeSetTimeout((...cbArgs: unknown[]) => {
      activeTimeouts.delete(handle);
      if (typeof handler === "function") {
        (handler as (...a: unknown[]) => void)(...cbArgs);
      }
    }, timeout, ...args);
    activeTimeouts.add(handle);
    return handle;
  }) as unknown as typeof setTimeout,
  globalThis.setTimeout,
);

const trackedClearTimeout = ((id?: ReturnType<typeof setTimeout>) => {
  if (id !== undefined) {
    activeTimeouts.delete(id);
  }
  nativeClearTimeout(id);
}) as typeof clearTimeout;

globalThis.setTimeout = trackedSetTimeout;
globalThis.clearTimeout = trackedClearTimeout;

afterAll(() => {
  if (vi.isFakeTimers()) {
    vi.useRealTimers();
  }
  for (const id of activeTimeouts) {
    nativeClearTimeout(id);
  }
  activeTimeouts.clear();
});

// Ant Design 表单/抽屉在 jsdom 并发 worker 下做角色查询与过渡截止计时常超过默认 1s，适当放宽异步查询超时。
// Ant Design forms/drawers in jsdom under concurrent workers often exceed the 1s default timeout; relax async query timeout.
configure({ asyncUtilTimeout: 5000 });

Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => false,
  }),
});

Object.defineProperty(navigator, "clipboard", {
  value: { writeText: async () => undefined },
  configurable: true,
});

// Ant Design observes component bounds in the browser. jsdom does not expose
// ResizeObserver, so provide the smallest deterministic test double.
class TestResizeObserver {
  observe() { return undefined; }
  unobserve() { return undefined; }
  disconnect() { return undefined; }
}

Object.defineProperty(window, "ResizeObserver", { writable: true, configurable: true, value: TestResizeObserver });
(globalThis as unknown as { ResizeObserver?: typeof TestResizeObserver }).ResizeObserver = TestResizeObserver;

// jsdom 不支持 getComputedStyle 的伪元素参数，会反复输出 "Not implemented" 噪音；测试中忽略该参数，行为与无伪元素时一致。
// jsdom does not implement the pseudo-element argument of getComputedStyle and logs "Not implemented"; ignore it in tests.
const nativeGetComputedStyle = window.getComputedStyle.bind(window);
window.getComputedStyle = ((element: Element) => nativeGetComputedStyle(element)) as typeof window.getComputedStyle;
