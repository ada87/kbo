const path = require('node:path');

module.exports = {
  packagerConfig: {
    name: 'KBO',
    executableName: 'kbo',
    appBundleId: 'com.xdnote.kbo',
    icon: path.resolve(__dirname, 'assets', 'icon'),
    asar: true,
    extraResource: [path.resolve(__dirname, '..', 'dist')],
    ignore: [
      /^\/src($|\/)/,
      /^\/forge\.config\.cjs$/,
      /^\/dist-electron\/.*\.map$/,
    ],
  },
  rebuildConfig: {},
  makers: [
    {
      name: '@electron-forge/maker-squirrel',
      platforms: ['win32'],
      config: {
        name: 'kbo',
        authors: 'ada87',
        description: 'KBO — Knowledge Base Organizer',
      },
    },
    {
      name: '@electron-forge/maker-zip',
      platforms: ['darwin', 'linux'],
    },
    {
      name: '@electron-forge/maker-dmg',
      platforms: ['darwin'],
    },
  ],
  publishers: [
    {
      name: '@electron-forge/publisher-github',
      config: {
        repository: { owner: 'ada87', name: 'kbo' },
        draft: true,
        prerelease: true,
      },
    },
  ],
};
