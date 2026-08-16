/**
 * GameState.js
 * -----------------------------------------------------------------------------
 * 所有游戏状态的基类。每个状态实现 enter/exit/update/render 四个生命周期方法。
 * 状态通过 done(nextName, payload) 切换到下一个状态。
 *
 * 对应设计文档 §10.3 状态机。
 *
 * 生命周期：
 *   enter(ctx, done, payload, gameCtx) → 初始化状态
 *   update(dtMs)                        → 每帧逻辑更新
 *   render(ctx, w, h)                   → 每帧渲染
 *   exit()                              → 离开状态时清理
 */

export class GameState {
  constructor() {
    this.ctx = null;
    this.done = null;
    this.payload = null;
    this.gameCtx = null;
    this.t = 0;
  }

  enter(ctx, done, payload, gameCtx) {
    this.ctx = ctx;
    this.done = done;
    this.payload = payload || {};
    this.gameCtx = gameCtx || {};
    this.t = 0;
  }

  update(dtMs) {
    this.t += dtMs;
  }

  render(ctx, w, h) {
    // 子类实现
  }

  exit() {
    // 子类实现：清理监听器/动画等
  }

  // 便捷访问器（getter + setter）
  get save()        { return this.gameCtx?.save; }
  set save(v)       { if (this.gameCtx) this.gameCtx.save = v; }

  get run()         { return this.gameCtx?.run; }
  set run(v) {
    if (!this.gameCtx) return;
    this.gameCtx.run = v;
    // 同步更新到 Game 实例，确保后续 goto 也能拿到
    if (typeof this.gameCtx.setRun === 'function') this.gameCtx.setRun(v);
  }

  get setRun()      { return this.gameCtx?.setRun; }

  get levelSystem() { return this.gameCtx?.levelSystem; }
  set levelSystem(v){ if (this.gameCtx) this.gameCtx.levelSystem = v; }
}
