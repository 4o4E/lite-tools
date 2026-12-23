interface VueComponent {
  vnode: { el: Node | null };
  subTree?: VNode;
  isUnmounted?: boolean;
}

interface VNode {
  component?: VueComponent;
  children?: VNode[] | string;
  dynamicChildren?: VNode[];
  suspense?: { activeBranch?: VNode; pendingBranch?: VNode };
}

// 标题栏、会话服务和聊天组件都可能早于加载器挂载。沿已渲染子树查找，不重复访问共享节点。
export function findComponent<T extends VueComponent>(matches: (component: T) => boolean): T | undefined {
  const seen = new Set<VNode>();
  function visit(node?: VNode): T | undefined {
    if (!node || typeof node !== "object" || seen.has(node)) return;
    seen.add(node);
    const component = node.component;
    if (component && !component.isUnmounted) {
      // QQ 内部组件的扩展字段由调用方的匹配条件识别。
      const candidate = component as T;
      if (matches(candidate)) return candidate;
      const found = visit(component.subTree);
      if (found) return found;
    }
    if (node.suspense) {
      const found = visit(node.suspense.activeBranch) ?? visit(node.suspense.pendingBranch);
      if (found) return found;
    }
    return visitChildren(node.children) ?? visitChildren(node.dynamicChildren);
  }
  function visitChildren(children?: VNode[] | string): T | undefined {
    if (!Array.isArray(children)) return;
    for (const child of children) {
      const found = visit(child);
      if (found) return found;
    }
  }
  return visit(document.querySelector("#app")?.__vue_app__?._container?._vnode);
}

export function updateComponentList() {
  findComponent((component) => {
    let el = component.vnode.el;
    while (el && !(el instanceof HTMLElement)) el = el.parentNode;
    if (el) {
      const list = el.__VUE__ ??= [];
      if (!list.includes(component)) list.push(component);
      if (!el.classList.contains("vue-component")) el.classList.add("vue-component");
    }
    return false;
  });
}
