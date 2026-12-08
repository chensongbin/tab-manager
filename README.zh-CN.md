# Tab Manager

在 Chrome 新标签页找回想看的网页、清掉重复标签、重新打开手头项目需要的一组链接。

[English](README.md) · [安装 Tab Manager](#安装)

## 能帮你做什么

### 标签散在几个窗口？直接搜

输入标题或网址的一部分，同时搜索各窗口的打开标签和 Workspace 里保存的链接。按方向键选中结果，回车就能跳过去。
直接回车可用 Google 搜索或访问输入的网址。在搜索下拉中开启浏览历史后，可以按标题或网址查找访问过的网页。

![输入关键词后同时显示打开的标签和 Workspace 已存链接，按回车切到选中的页面。](docs/demo/search-tabs.gif)

### 同一页开了好几份？一键清理

首页会标出每个网页开了几份，还能一次清理不同窗口里的多余副本。去重会保留至少一份，并保护固定标签、正在播放的标签、Chrome 原生组里的标签和通过 Workspace 打开的标签。

![点击清理重复项后，多余副本消失，保留的标签仍在列表中。](docs/demo/remove-duplicates.gif)

### 下次接着做项目，一次打开整组标签

把项目文档、任务看板和参考资料存到一个 Workspace，在当前窗口或独立窗口一键打开。做完可以关闭这组标签，已保存的链接下次还能继续用。

![打开 Workspace 后，三个已存标签同时出现。关闭 Workspace 后，已存链接仍在。](docs/demo/reopen-workspace.gif)

## 安装

1. 从 [GitHub Releases](https://github.com/chensongbin/tab-manager/releases/latest) 下载扩展 ZIP 并解压。
2. 在桌面 Chrome 打开 `chrome://extensions`，开启「开发者模式」。
3. 点击「加载已解压的扩展程序」，选择直接包含 `manifest.json` 的目录。
4. 打开新标签页。

升级时将新版本解压覆盖到原目录，再在扩展卡片上点「重新加载」。Chrome 通过目录路径识别当前这个未打包扩展及其保存的数据。

如果还没有 ZIP，可以[从源码构建](#从源码构建)。平时可以把扩展固定到 Chrome 工具栏，或在 `chrome://extensions/shortcuts` 为 **Back to Tab Manager** 设置快捷键。

## 数据与权限

Workspace 保存列表使用 `chrome.storage.local`。运行绑定和未完成操作使用 `chrome.storage.session`，Chrome 重启后会清空。首页使用扩展内的资源和 Chrome 本地网站图标缓存。 [完整权限说明](README.md#privacy-and-permissions)

## 从源码构建

使用 Node.js 24 和 npm，依次运行 `npm ci` 和 `npm run build`，然后在 Chrome 加载 `dist/`。

测试、页面评审和发布步骤见[贡献指南](CONTRIBUTING.md)。第三方许可见[致谢](README.md#credits)。
