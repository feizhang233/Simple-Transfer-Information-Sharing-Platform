# 本地数据库备份

`snapshots/` 仅用于开发者在本地临时保存数据库快照，目录已加入 `.gitignore`。不要将真实业务数据库、账户信息、回单元数据或生产环境导出文件提交到版本库。

恢复到当前 Docker Compose 的 MySQL：

```bash
gunzip -c database/snapshots/payment_platform_YYYY-MM-DD.sql.gz | \
docker compose exec -T mysql sh -c \
'exec mysql -uroot -p"$MYSQL_ROOT_PASSWORD" payment_platform'
```

恢复前应先备份目标数据库，并确认 MySQL 容器状态正常。备份文件应通过受控的私有存储传递，并按照团队的数据保留规则及时清理。
