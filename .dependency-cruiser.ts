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
      name: "browser-and-shared-code-do-not-import-node",
      severity: "error",
      from: { path: "^(apps/renderer|packages/(desktop|rentals|platforms))/src/" },
      to: { dependencyTypes: ["core"], preCompilationOnly: false },
    },
    {
      name: "libraries-do-not-depend-on-apps",
      severity: "error",
      from: { path: "^packages/" },
      to: { path: "^apps/" },
    },
    {
      name: "rental-domain-is-independent",
      severity: "error",
      from: { path: "^packages/rentals/src/" },
      to: { path: "^packages/(?!rentals/)" },
    },
    {
      name: "catalog-and-platforms-use-only-rentals",
      severity: "error",
      from: { path: "^packages/(catalog|platforms)/src/" },
      to: { path: "^packages/", pathNot: ["^packages/$1/", "^packages/rentals/"] },
    },
    {
      name: "local-imports-stay-in-workspace",
      severity: "error",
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
    exclude: { path: "^(apps|packages)/[^/]+/(dist|coverage)/" },
    tsPreCompilationDeps: "specify",
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "node", "default", "types"],
    },
  },
} satisfies IConfiguration;
