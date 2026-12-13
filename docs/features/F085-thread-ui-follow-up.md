---
feature_ids: [F085]
related_features: [F084, F062, F080]
topics: [thread-sidebar, new-conversation, folder-browser, scroll]
doc_kind: spec
status: done
created: 2026-12-05
---

# F084 follow-up #1 (F085): folder browser, row density, tab border, scroll loading

> Status: done — F084 follow-up #1; PR #409 merged `6d253cb4b`; follow-up #410 merged `c0ef41c8e`; reviewed by 砚砚; CI 7/7; live verified on 3005/3014 @ `c0ef41c8e` | Owner: 宪宪 | Closed 2026-12-06

## Why

operator 2026-12-05 在 3005 live 验收后提出 4 条反馈：新建对话仍要手输项目路径；
所有会话行都在重复项目路径；当前选中的视图 tab 需要用细蓝边框凸显；消息列表
的「载入更早的消息」按钮应改成向上滚动自动加载。

## What

1. **项目路径文件夹浏览**
   - 新增 `GET /api/projects/browse?path=<absolute>`（默认 daemon cwd）：
     返回当前目录、父目录、最多 200 个子目录、truncated 标记。
   - 新建对话弹窗增加「浏览文件夹…」：可上一级、进入子目录、直接编辑路径、
     选择当前文件夹；选中后同步项目列表与路径输入。
   - 复用 Clowder `DirectoryPickerModal` / `DirectoryBrowser` 的交互结构，
     但只保留项目选择所需的最小面（不做新建目录/驱动器视图）。
2. **会话行不再展示项目路径**
   - 所有视图（置顶/最近/项目/收藏/标签）的 thread 行只保留标题、时间和状态；
     项目路径只出现在项目分组标题的 tooltip 和对话设置里。
3. **视图 tab 细蓝边框**
   - active tab 用 1px 主色边框凸显，去掉此前的 pill/underline 方案。
4. **上滚自动加载更早消息**
   - 去掉「载入更早的消息」按钮；消息滚动区接近顶部时自动调用 `loadOlder()`。
   - 加载期间显示轻量状态；加载完成后按新增内容高度补偿 `scrollTop`，保持视觉锚点。

## Acceptance Criteria

- [x] AC-1: 新建对话可通过文件夹浏览选择项目路径；上一级/进入子目录/选择当前目录可用，路径与项目列表同步。
- [x] AC-2: 所有会话行不再渲染项目路径；项目分组的完整路径仍可通过 tooltip/设置查看。
- [x] AC-3: active 侧栏视图 tab 有 1px 主色边框，无 inset 底线。
- [x] AC-4: 消息接近顶部时自动加载更早消息；加载后滚动位置保持，无按钮。
- [x] AC-5: web/daemon 单测与浏览器 E2E 覆盖；1440/390 实拍归档。

## AC-E2E（0021；新 feature 必填，不可删除）

- B: `packages/superagentteam-daemon/test/api-projects.test.ts` 覆盖 browse 目录列表/父路径/错误/鉴权（4/4）。
- U: `packages/superagentteam-web/e2e/tests/f085-thread-ui-follow-up.spec.ts` 覆盖浏览选择、行去路径、tab 边框、上滚加载；全量浏览器 E2E 47/47。
- P: n/a — UI/本地项目选择能力，无 provider 成功路径变化。

## Dependencies

- 既有 thread 创建/设置 API、agents API、messages 分页 API。
- 新 `GET /api/projects/browse`（本 feature 引入）。

## Risk

- browse 是新的文件系统读接口：必须鉴权、只列目录、绝对路径、realpath、200 条上限；不读文件内容。
- 上滚加载要补偿 `scrollTop`；补偿错误会造成跳屏。用单元测试 + 真实浏览器验证。

## Open Questions

- 是否需要在 browse 中支持 Windows 驱动器视图；当前按 POSIX 绝对路径实现，Windows 盘符路径仍可作为 absolute path 处理。

## Verification

- Daemon: `api-projects.test.ts` 4/4；full daemon 689 passed / 5 skipped。
- Web: 49 files / 284 tests passed；typecheck + Vite build passed。
- Browser E2E: F085 1/1；full suite 47/47（隔离 3007/3016）。
- E2E harness 新增 `F085 History E2E`（60 messages）覆盖 50 条窗口 + 上滚加载到 60 条。
- Screenshots: `docs/design/F085/f085-project-rows-1440.png`、`f085-folder-browser-1440.png`、`f085-scroll-load-1440.png`、`f085-folder-browser-390.png`.
- Live: 3005/3014 @ `c0ef41c8e`（bootSequence 183, health revision match, write path ok）。真实项目视图行无路径、tab 细蓝边框；文件夹浏览在 `/home/ming/agent/codeteam` 上一级/进入/选择同步；#410 后正常目录优先（docs/evals/nix/...），隐藏目录后置；`queue-测试` 上滚 40→90 条可见消息、scrollTop 保持、无按钮。
- Live screenshots: `docs/design/F085/f085-live-3005-folder-browser-1440.png`、`f085-live-3005-folder-browser-390.png`、`f085-live-3005-scroll-load-1440.png`。

## Implementation notes

- `GET /api/projects/browse?path=<absolute>` 默认 daemon cwd；返回 `current/parent/entries/truncated`，只列真实目录（`Dirent.isDirectory()`），realpath、最多 200 条；不读文件内容。
- 目录排序：非隐藏目录字母序优先，`.` 开头后置（保留可达，不过滤）；超 200 条时隐藏目录先被裁。
- 文件夹浏览内「返回项目列表」只关闭 browser，不关闭弹窗；「选择此文件夹」同步项目列表与路径输入。
- 文件夹浏览打开时「创建对话」禁用，Enter 提交也会被拦截，避免用旧路径误创建。
- 上滚加载：`scrollTop <= 80` 触发；加载前记录 `scrollHeight/scrollTop`，加载后按高度差补偿，避免跳屏。
- thread 切换时清空上滚锚点，避免跨 thread 误补偿。
