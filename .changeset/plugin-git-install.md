---
"@henira/config-loader": patch
"@henira/server": patch
"@henira/protocol": patch
"@henira/plugin-manager": patch
"@henira/plugin-ui-settings": patch
"@henira/plugin-ui-foundation": patch
---

插件安装 npm 通道扩收 git 形态（GitHub 拉取）：设置页「添加插件」表单、plugin_manager 工具、REST 安装口三面同框收 `github:用户/仓库`（及 `gitlab:`/`bitbucket:`/`gist:` 简写）、GitHub 等网页链接、`git+` 传输 URL、`user/repo` 简写——不造下载器，直接透传 npm pack（npm 原生吃 git 源），解包/engines 预检/放行卡/落新删旧全链复用。git 来源 id 从解包后清单 name 按同规则换算（`@henira/<x>` 剥 scope / 非 scoped 原样 / 其他 scoped 拒装）；不接 version 参数（钉版本在 spec 尾带 `#ref`，给了报 unsupported-source）。安全面：npm-fetch 层新增 spec 字符白名单统一闸（SAFE_SPEC），npm 名与 git 形态同过一道闸，shell 元字符注入面维持封死。git 拉取会跑对方仓库的 prepare 脚本（npm 老规矩，dsh pnpm 克隆同层）；信任要求写在装包前看得见的地方——设置页表单提示与工具描述同文告知「GitHub 来源会在安装时执行该仓库的构建脚本，只装可信来源」，不加交互拦截（npm 生态同层行为，安装侧已有 engines 门 / 放行卡 / 指纹闸系列）。零契约破坏——Patch（版本纪律：minor 只给真破坏）。
