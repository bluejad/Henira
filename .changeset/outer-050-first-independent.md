---

"@henira/plugin-attachments": minor
"@henira/plugin-ask-user": minor
"@henira/plugin-breaker": minor
"@henira/plugin-commands": minor
"@henira/plugin-compaction": minor
"@henira/plugin-fs": minor
"@henira/plugin-fs-search": minor
"@henira/plugin-fs-tools": minor
"@henira/plugin-goal": minor
"@henira/plugin-hooks": minor
"@henira/plugin-mcp": minor
"@henira/plugin-shell": minor
"@henira/plugin-shell-tools": minor
"@henira/plugin-skills": minor
"@henira/plugin-subagent": minor
"@henira/plugin-subagent-tools": minor
"@henira/plugin-todo": minor
"@henira/plugin-web": minor
"@henira/plugin-web-search-deepseek": minor
"@henira/plugin-web-search-tavily": minor
"@henira/plugin-web-tools": minor
---

外圈 21 独立版本首发（D-112 决定 10「改了哪个发哪个」）：退出 fixed 同号组，各自从 0.4.0 升 0.5.0——此后每件按自己的 changeset 独立走版。本批同时给 4 只宿主耦合件（goal/hooks/mcp/subagent）补上 `engines.henira` 兼容门字段（17 直构件批 2 已带）；`^0.4` → `^0.5` 的值翻牌在 0.5.0 ritual 与壳版本号同提交落地，npm 先不发。
