/** @type {import('next').NextConfig} */
const nextConfig = {
  // Screenshots/data live outside the build output
  webpack: (config) => {
    // Loaded from node_modules at runtime, not bundled: axe injects its own source file into
    // pages, and a webpack-wrapped copy fails there ("exports is not defined").
    config.externals = [...(config.externals || []), "playwright", "axe-core", "@axe-core/playwright"];
    return config;
  },
};

module.exports = nextConfig;
