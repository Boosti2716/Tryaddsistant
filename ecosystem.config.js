module.exports = {
  apps: [
    {
      name: 'telegram-taskbot',
      script: 'dist/index.js',
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: '500M',
      env: {
        NODE_ENV: 'production',
      },
      exp_backoff_restart_delay: 1000,
      log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
      error_file: '/var/log/taskbot/error.log',
      out_file: '/var/log/taskbot/output.log',
      merge_logs: true,
    },
  ],
};
