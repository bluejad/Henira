export {
  ATTACHMENT_LIMITS,
  type ConfigLoaderOptions,
  CredentialMissingError,
  createConfigService,
  type HeniraConfigService,
  NoDefaultModelError,
  validateAttachments,
} from "./config.js";
export {
  Dictionary,
  type DictionaryProvider,
  type ModelsOverrideFile,
  SNAPSHOT,
} from "./dictionary.js";
export {
  CORE_SLOTS,
  compareVersions,
  type EngineModuleLoad,
  invalidateShipModule,
  loadEngineModule,
  loadShipModule,
  type McpServerDecl,
  type McpSlotInfo,
  matchesEngineRange,
  npmIdOf,
  OFFICIAL_PRESET_IDS,
  PATCH_PROTECTED_PLUGIN_IDS,
  type PluginDiscovery,
  type PluginManifest,
  type PluginOrigin,
  type PluginOverrideInfo,
  type PluginPatchDecl,
  type PluginPatchInfo,
  type PluginPatchStatus,
  type PluginSettingsEntry,
  type PluginState,
  type PluginUiManifest,
  type PreparePatches,
  type PrepareResult,
  pluginNameMatchesId,
  preparePlugins,
  scanPlugins,
  withToolOwner,
} from "./discovery.js";
export {
  cleanupStaleInstallArtifacts,
  detectInstalled,
  type InstallFailureCode,
  type InstallPluginInput,
  installPlugin,
  type PluginSource,
} from "./install.js";
export { type HeniraConfig, loadConfig } from "./load.js";
export {
  expandMcpServers,
  parseResourceAddress,
  scrubSpawnEnv,
} from "./mcp-expand.js";
export {
  fetchNpmPackage,
  NpmFetchError,
  type NpmFetchFailureCode,
  npmLatestVersion,
} from "./npm-fetch.js";
export {
  addPermissionRule,
  globalPermissionsPath,
  PermissionRulesFileError,
  projectPermissionsPath,
  type RemovePermissionRuleResult,
  readPermissionRules,
  removePermissionRule,
  sanitizePermissionRules,
} from "./permissions.js";
export {
  PLUGIN_DATA_MAX_ENTRIES,
  type PluginDataUsage,
  pluginDataDir,
  pluginDataUsage,
  removePluginData,
} from "./plugin-data.js";
export {
  ALL_PRESET_IDS,
  bundledSkillDirs,
  CORE_RESERVED_IDS,
  defaultPreset,
  HOST_COUPLED_OUTER_IDS,
  INNER_PRESET_IDS,
  INTERFACE_PRESET_IDS,
  OUTER_PRESET_IDS,
  type PluginEntry,
} from "./preset.js";
export {
  scanUiAssets,
  type UiAssetLocale,
  type UiAssets,
  type UiAssetTheme,
} from "./ui-assets.js";
export { workspacePackageVersion } from "./workspace-version.js";
