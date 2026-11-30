// Learn more: https://docs.expo.dev/guides/customizing-metro/
const { getDefaultConfig } = require('expo/metro-config');
const fs = require('fs');
const path = require('path');

const config = getDefaultConfig(__dirname);

// The Vanilla icon manifest is generated locally and never committed. When it is missing,
// resolve the import to an empty stub so the app builds and falls back to Lucide.
const MANIFEST = path.resolve(__dirname, 'assets/icons-local/manifest.js');
const STUB = path.resolve(__dirname, 'src/icons.empty.js');
const upstream = config.resolver.resolveRequest;

config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName.endsWith('icons-local/manifest')) {
    return { type: 'sourceFile', filePath: fs.existsSync(MANIFEST) ? MANIFEST : STUB };
  }
  // Web preview only: the DOM build of react-three-fiber has the same Canvas API as the native one.
  if (platform === 'web' && moduleName === '@react-three/fiber/native') {
    return (upstream ?? context.resolveRequest)(context, '@react-three/fiber', platform);
  }
  return (upstream ?? context.resolveRequest)(context, moduleName, platform);
};

module.exports = config;
