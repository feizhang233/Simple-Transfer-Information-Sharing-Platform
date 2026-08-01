# MySQL 数据库快照

`snapshots/` 中的压缩 SQL 文件包含真实业务数据，只能保存在私有仓库中。

恢复到当前 Docker Compose 的 MySQL：

```bash
gunzip -c database/snapshots/payment_platform_YYYY-MM-DD.sql.gz | \
docker compose exec -T mysql sh -c \
'exec mysql -uroot -p"$MYSQL_ROOT_PASSWORD" payment_platform'
```

恢复前应先备份目标数据库，并确认 MySQL 容器状态正常。Git 中的文件是生成时点快照，不会自动包含之后新增或修改的数据。
