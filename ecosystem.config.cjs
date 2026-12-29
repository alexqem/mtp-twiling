module.exports = {
  apps: [
    {
      name: "mtp-terminal",
      script: "bun",
      args: "run dist/server.js",
      interpreter: "none",
      cwd: __dirname,
      instances: 1,
      autorestart: true,
      max_memory_restart: "256M",
      out_file: "/dev/null",
      error_file: "./logs/error.log",
      merge_logs: true,
      time: true,
      env: {
        HOST: process.env.HOST || "127.0.0.1",
        PORT: process.env.PORT || "5210",
        TBANK_TOKEN_FILE: process.env.TBANK_TOKEN_FILE || "",
        NODE_EXTRA_CA_CERTS:
          process.env.NODE_EXTRA_CA_CERTS || "/etc/ssl/certs/ca-certificates.crt"
      }
    }
  ]
};
