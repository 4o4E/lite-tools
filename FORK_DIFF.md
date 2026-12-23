# 与上游 v5 的差异

本表对照 [4o4E/lite-tools 的 main](https://github.com/4o4E/lite-tools/tree/main) 与 [xiyuesaves/lite-tools 的 dev/v5](https://github.com/xiyuesaves/lite-tools/tree/dev/v5)。旧版见 [archive/v4](https://github.com/4o4E/lite-tools/tree/archive/v4)。

**上游已核对至 [3193a36](https://github.com/xiyuesaves/lite-tools/commit/3193a36e6f6bca118be224a1c0eca656db24c3fa)**（2026-12-03）。本次[比较范围](https://github.com/xiyuesaves/lite-tools/compare/540a8c45e59d15f8bea016a8d62ca25991618eca...3193a36e6f6bca118be224a1c0eca656db24c3fa)从共同基线 `540a8c4` 开始。按功能选择性合入，核对位置不等于完整合并。

## 已吸收的上游修复

| 上游提交 | 解决的问题 | 本 fork 的处理 |
| --- | --- | --- |
| [39b377b](https://github.com/xiyuesaves/lite-tools/commit/39b377b) | 壁纸和容器透明度使用了错误的类型转换 | 直接按数值百分比计算，保留小数和 0。 |
| [4a120e8](https://github.com/xiyuesaves/lite-tools/commit/4a120e8) | 节点替换、属性变化或 Vue 延迟赋值时遗漏初始化 | 跟踪当前匹配节点；仅在节点存在且仍缺属性时共用轮询。 |
| [89897b3](https://github.com/xiyuesaves/lite-tools/commit/89897b3)、[2cb8712](https://github.com/xiyuesaves/lite-tools/commit/2cb8712) | 加载器启动较晚，可能漏掉聊天组件 | 聊天区出现后等待 5 秒，超时重新扫描一次，最多再等 5 秒；仍失败则提示，不无限重试。 |
| [3193a36](https://github.com/xiyuesaves/lite-tools/commit/3193a36) | 样式尚未生效时页面已启动 | 页面、设置、壁纸和表情增强等待对应样式。并发请求共享一次加载，失败或 10 秒超时后清理，允许再次加载。 |

## 本 fork 的功能差异

| 场景 | 相对上游的变化 |
| --- | --- |
| 主窗口与私聊 | Esc 保留主窗口、禁止拖出会话、禁止双击会话开窗、双击群头像在已有主窗口私聊，四项独立开关。保留右键独立聊天和头像右键戳一戳，可选 Windows 原生戳一戳接口。 |
| 消息与菜单 | 点击群昵称插入 @，可选右键或悬浮复读，保留提及、回复和自己的气泡，支持纯 QQ 表情。支持右键复制到输入框、昵称后显示时间、菜单逐项配色和单条消息内拖选。 |
| 表情 | 补全贴表情列表、Noto 表情、按账号缓存原生收藏表情分页、动图缩略图和表情包放大预览。 |
| 界面与查看器 | 可隐藏侧栏推广和群通知的「更多群聊」，适配新版功能栏。图片查看器支持复用空白窗口、Esc 隐藏和独立的缩放增强。 |
| 稳定性与数据 | 避免重复加载 preload；按账号迁移配置，自动覆盖前备份，写入时通过临时文件替换。 |

详细开关、适用范围和备份规则见 [README](./README.md#使用说明)。

## 有意保留的构建差异

- `pnpm run build:alpha` 用项目版本号生成 ZIP，便于无标签的本地构建，也供 fork 的 alpha 发布流程使用。设置页保留版本号和构建日期，不显示内部测试横幅。上游无标签的 `build` 只编译，不打包；本 fork 的 `build` 仍要求版本标签。
- 保留 pnpm 10.32.1 和现有 TypeScript 构建配置，与 fork 的 CI 一致。组件扫描复用 QQ 已加载的 Vue 实例，不额外安装 Vue。
- 保留现有 `dev` 和 QwQNT 入口，不引入上游开发模式的延迟注入及构建时改写 `package.json` 的行为。

## 维护方式

每次同步从上方的「已核对至」提交与新的 `dev/v5` 比较，逐项核对修复和保留差异，更新比较链接及基线。新增、删除 fork 功能或上游已提供同等功能时，在同一批变更中更新本表和对应使用说明。
