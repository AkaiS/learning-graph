// Loaded with --import before server/index.ts (see the dev:api script), so the
// OpenTelemetry auto-instrumentations patch node:http before Hono imports it.
// The write token is read from .logfire/logfire_credentials.json, or LOGFIRE_TOKEN when set.
import * as logfire from '@pydantic/logfire-node'

logfire.configure({
  serviceName: process.env.LOGFIRE_SERVICE_NAME ?? 'learning-graph-api',
  serviceVersion: process.env.npm_package_version,
  environment: process.env.LOGFIRE_ENVIRONMENT ?? process.env.NODE_ENV ?? 'development',
  nodeAutoInstrumentations: {
    // One span per file read; the migrator and the Agent SDK read many files.
    '@opentelemetry/instrumentation-fs': { enabled: false },
    // Leave out the exporter's own POSTs to Logfire.
    '@opentelemetry/instrumentation-http': {
      ignoreOutgoingRequestHook: (request) => String(request.hostname ?? request.host ?? '').includes('pydantic.dev'),
    },
  },
})
