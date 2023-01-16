# Simple Web base

# Conventions 
1. Sử dụng 4 dấu cách thay vì 1 dấu tab
2. Trong file pug sử dụng 2 dấu cách.

# Install:

## Cài redis 
sudo yum install -y redis
sudo systemctl enable redis
sudo systemctl start redis

apt install nginx build-essential detault-jdk
useradd -m epg

## Nodejs
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.38.0/install.sh | bash
source ~/.bashrc

nvm install v12

npm install -g pm2

pm2 startup

## configuration
copy file ```config/template.js``` thành ```config/dev.js```
update các tham số trong file config


## cài dependencies

```shell
npm install
```

## setup database

```shell
cd scripts
node setup.js db --action init-all

#khởi tạo danh sách các tỉnh/huyện/xã
node setup.js db --action insert-vn-province

#tạo super user với username là admin và mật khẩu là 123456
node setup.js admin --username admin --password 123456

```
## Chạy:

để chạy dev:
```
npm run dev
```
lúc này có thể truy cập trang web ở http://localhost:3405