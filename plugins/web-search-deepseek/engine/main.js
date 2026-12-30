// D-112 批 2 外圈盘上化装载入口：npm 拉包落 `plugins/web-search-deepseek/` 后由装配层 jiti 装载。
// 工厂直构（本件无宿主入参——skills/commands 的家目录参有 ~/.henira 缺省，盘上形态天然正确）；
// @henira/* 依赖由宿主 engineAlias 指到唯一实例（禁自带副本，plugins.md §4）。
import { deepseekSearchPlugin } from "../dist/index.js";

export default deepseekSearchPlugin();
