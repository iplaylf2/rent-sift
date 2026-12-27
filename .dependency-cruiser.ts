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
      name: "rentals-independent-of-storage",
      severity: "error",
      from: { path: "^packages/rentals/src/" },
      to: { path: "^packages/catalog/" },
    },
    {
      name: "no-node-in-browser-code",
      severity: "error",
      from: { path: ["^apps/client/ui/", "^packages/rentals/src/"] },
      to: { dependencyTypes: ["core"], preCompilationOnly: false },
    },
    {
      name: "no-server-runtime-in-browser-code",
      severity: "error",
      from: { path: ["^apps/client/ui/", "^packages/rentals/src/"] },
      to: {
        path: [
          "^apps/client/src/",
          "^packages/catalog/",
          "/(patchright(-core)?|@modelcontextprotocol/server)/",
        ],
        preCompilationOnly: false,
      },
    },
    {
      name: "no-development-code-in-runtime",
      severity: "error",
      from: { path: "^(apps|packages)/[^/]+/(src|ui)/" },
      to: { path: "^(apps|packages)/[^/]+/(test/|scripts/|vite\\.config\\.ts$)" },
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
      conditionNames: ["import", "node", "default"],
    },
  },
} satisfies IConfiguration;
