---
'@semspec/core': minor
'@semspec/plugin-api': minor
'@semspec/adapter-junit': minor
'@semspec/adapter-vitest-json': minor
---

Add plugins. A plugin is an npm package that reads one report format. The profile names it in the key `adapter` of an evidence entry, by a short name, a package name or a path to a module. Semspec looks for `@semspec/adapter-<name>`, then `semspec-adapter-<name>`, in the packages that the project installed, and never installs a plugin. The new package `@semspec/plugin-api` holds the port types, the plugin API version, `definePlugin` and a conformance kit for plugin authors. The JUnit and Vitest JSON adapters move into the packages `@semspec/adapter-junit` and `@semspec/adapter-vitest-json`, and profiles keep working. The new command `semspec plugins` lists the plugins of a profile. The package `@semspec/core` takes the port types from `@semspec/plugin-api` and re-exports them.
