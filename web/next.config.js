/** @type {import('next').NextConfig} */
const dashboardApiUrl = process.env.DASHBOARD_API_URL || `http://127.0.0.1:${process.env.DASHBOARD_PORT || '3001'}`;

const nextConfig = {
  async rewrites() {
    return [
      {
        source: '/api/:path*',
        destination: `${dashboardApiUrl}/api/:path*`,
      },
    ];
  },
};

module.exports = nextConfig;
