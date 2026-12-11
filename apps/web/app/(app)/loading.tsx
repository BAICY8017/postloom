// 动态页面也能先切换到等待态，避免菜单点击后像没有响应；不冒充数据已加载。
export default function Loading() {
  return <section className="shell-loading" role="status" aria-live="polite" aria-busy="true">
    <p>正在打开页面…</p>
    <div aria-hidden="true"><div className="shell-loading-line" /><div className="shell-loading-panel" /></div>
  </section>
}
