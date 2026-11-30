import React from 'react';
import { registerRootComponent } from 'expo';
import { CrashBoundary, CrashScreen, installCrashHandler } from './src/crash';

// Catch JavaScript errors before anything else loads, so a startup failure shows a message
// instead of closing the app.
installCrashHandler();

// Backstop for Node-only APIs some libraries call at load time (e.g. three's deprecated CJS entry
// calls process.emitWarning). React Native has a minimal `process`; give it a no-op.
const proc = (globalThis as { process?: { emitWarning?: (...a: unknown[]) => void } }).process;
if (proc && typeof proc.emitWarning !== 'function') proc.emitWarning = () => {};

let Root: React.ComponentType;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const App = require('./App').default as React.ComponentType;
  Root = () => React.createElement(CrashBoundary, null, React.createElement(App));
} catch (e) {
  const err = e as Error;
  Root = () => React.createElement(CrashScreen, { error: { message: `While loading the app: ${err?.message ?? e}`, stack: String(err?.stack ?? '') } });
}

// registerRootComponent calls AppRegistry.registerComponent('main', () => Root) and sets up
// the environment for Expo Go or a native build.
registerRootComponent(Root);
