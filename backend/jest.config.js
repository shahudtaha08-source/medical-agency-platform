/** Jest config — ts-jest preset, matching the NestJS tsconfig. */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  rootDir: '.',
  roots: ['<rootDir>/src'],
  testRegex: '.*\\.spec\\.ts$',
  moduleFileExtensions: ['js', 'json', 'ts'],
  transform: {
    '^.+\\.ts$': ['ts-jest', { tsconfig: 'tsconfig.json' }],
  },
  // Specs never import the Prisma client; keep transform+TS happy without DB access.
  globals: {
    'ts-jest': { isolatedModules: true },
  },
};
