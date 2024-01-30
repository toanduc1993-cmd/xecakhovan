## Cấu hình nginx maintenance mode

```conf
geo $maintenance_SITE {
    default off;             # Set to 'on' to enable maintenance mode
    123.123.123.120/29 off;
}

server {
    if ($maintenance_SITE = on) {
        return 503;
    }

    error_page 503 @maintenance;

    location @maintenance {
        root /home/ipcoms/lilog/html;
        rewrite ^(.*)$ /maintenance.html break;
    }
}
```

## Upgrade Node Vesion

nvm install v18
nvm use v18
npm install -g pm2
cd 
npm rebuild
