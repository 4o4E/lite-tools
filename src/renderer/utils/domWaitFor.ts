export class WaitTimeoutError extends Error {}

type Waiter = {
  check: () => boolean;
  reject: (error: unknown) => void;
  timeoutId?: number;
  poll: boolean;
};

const waiters = new Set<Waiter>();
let observer: MutationObserver | undefined;
let pollId: number | undefined;

function remove(waiter: Waiter) {
  waiters.delete(waiter);
  window.clearTimeout(waiter.timeoutId);
  if (!waiters.size) {
    observer?.disconnect();
    observer = undefined;
  }
}

function checkWaiters(pollOnly = false) {
  let needsPoll = false;
  for (const waiter of waiters) {
    if (pollOnly && !waiter.poll) continue;
    try {
      if (waiter.check()) remove(waiter);
      else if (waiter.poll) needsPoll = true;
    } catch (error) {
      remove(waiter);
      waiter.reject(error);
    }
  }
  updatePolling(needsPoll);
}

// Vue 赋值不会触发 DOM 变化。只有节点已出现、属性尚未就绪时才轮询。
function updatePolling(needed: boolean) {
  if (needed && pollId === undefined) {
    pollId = window.setInterval(() => checkWaiters(true), 100);
  } else if (!needed && pollId !== undefined) {
    window.clearInterval(pollId);
    pollId = undefined;
  }
}

async function waitFor<T>(
  target: string | HTMLElement,
  read: (element: HTMLElement) => T | undefined,
  timeout: number | undefined,
  description: string,
): Promise<T> {
  const { promise, resolve, reject } = Promise.withResolvers<T>();
  const waiter: Waiter = {
    reject,
    poll: false,
    check() {
      // 按选择器等待时，QQ 可能已用新节点替换了原节点。
      const element = typeof target === "string" ? document.querySelector<HTMLElement>(target) : target;
      this.poll = !!element;
      if (!element) return false;
      const result = read(element);
      if (result === undefined) return false;
      resolve(result);
      return true;
    },
  };
  if (waiter.check()) return promise;
  if (!observer) {
    const next = new MutationObserver(() => checkWaiters());
    next.observe(document, { childList: true, subtree: true, attributes: true });
    observer = next;
  }
  waiters.add(waiter);
  if (waiter.poll) updatePolling(true);
  if (timeout !== undefined) {
    waiter.timeoutId = window.setTimeout(() => {
      remove(waiter);
      if (waiter.poll) updatePolling(Array.from(waiters).some((item) => item.poll));
      reject(new WaitTimeoutError(description));
    }, timeout);
  }
  return promise;
}

export function waitForElement(selector: string, timeout?: number): Promise<HTMLElement> {
  return waitFor(selector, (element) => element, timeout, `waitForElement timeout: ${selector}`);
}

export function waitForInstance(
  target: string | HTMLElement,
  propPath: string,
  timeout?: number,
) {
  const keys = propPath.replace(/\[(\w+)\]/g, ".$1").split(".").filter(Boolean);
  return waitFor(target, (element) => {
    if (!element.__VUE__) return;
    for (const instance of element.__VUE__) {
      if (instance.isUnmounted) continue;
      let value = instance;
      for (const key of keys) value = value?.[key];
      if (value !== undefined) return { element, instance, value };
    }
  }, timeout, `waitForInstance timeout: ${propPath}`);
}
