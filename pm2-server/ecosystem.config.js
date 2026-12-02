module.exports = {
    apps : [
        {
            name: 'PM2 Server',
            script: './index.js',
            env: {
                NODE_ENV: 'development',
            },
            env_production: {
                NODE_ENV: 'production',
            }
        },
    ]
}
