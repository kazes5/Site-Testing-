/** @type {import('next').NextConfig} */
const nextConfig = {
  // Screenshots/data live outside the build output
  webpack: (config) => {
    config.externals = [...(config.externals || []), "playwright"];
    return config;
  },
};

module.exports = nextConfig;
