import type { IConfiguration } from "dependency-cruiser";

export default {
  forbidden: [
    {
      name: "no-unresolved",
      severity: "error",
      from: {},
      to: { couldNotResolve: true },
    },
    {
      name: "no-cycles",
      severity: "error",
      from: {},
      to: { circular: true },
    },
    {
      name: "libraries-do-not-depend-on-apps",
      severity: "error",
      from: { path: "^packages/" },
      to: { path: "^apps/" },
    },
    {
      name: "local-imports-stay-in-workspace",
      severity: "error",
      // Production code stays in src. Tests and tooling may access their own workspace.
      from: { path: "^((?:apps|packages)/[^/]+/(?:src/)?)" },
      to: { dependencyTypes: ["local"], pathNot: "^$1" },
    },
    {
      name: "no-development-dependencies-in-release",
      severity: "error",
      from: { path: "^(apps|packages)/[^/]+/src/" },
      to: { dependencyTypes: ["npm-dev", "npm-no-pkg"], preCompilationOnly: false },
    },
  ],
  options: {
    doNotFollow: { path: "(^|/)node_modules/" },
    exclude: { path: "^(apps|packages)/[^/]+/(dist|coverage|\\.moon)/" },
    tsPreCompilationDeps: "specify",
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "node", "default", "types"],
    },
  },
} satisfies IConfiguration;
