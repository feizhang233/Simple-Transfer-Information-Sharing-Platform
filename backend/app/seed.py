from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from .models import User
from .security import ROLE_ADMIN, ROLE_ORDER_CREATOR, ROLE_REVIEWER, hash_password

INITIAL_USERS = (
    ("user1", "财务录入", ROLE_ADMIN),
    ("user2", "付款执行", ROLE_ORDER_CREATOR),
    ("user3", "复核审批", ROLE_REVIEWER),
)

# 生产环境中可能已改名的管理员身份（按用户名或显示名匹配）
ADMIN_IDENTITIES = {
    "usernames": ("user1", "feizhang"),
    "names": ("FEIZHANG", "财务录入"),
}

# 确认转账执行人：生产显示名为「大博」，对应订单创建人角色
TRANSFER_IDENTITIES = {
    "usernames": ("user2",),
    "names": ("大博", "付款执行"),
}


def _promote_users(db: Session, identities: dict[str, tuple[str, ...]], role: str) -> bool:
    users = list(
        db.scalars(
            select(User).where(
                or_(
                    User.username.in_(identities["usernames"]),
                    User.name.in_(identities["names"]),
                )
            )
        )
    )
    if not users:
        return False
    changed = False
    for user in users:
        if user.role != role:
            user.role = role
            changed = True
        if not user.active:
            user.active = True
            changed = True
    if changed:
        db.commit()
    return changed


def ensure_admin_user(db: Session) -> bool:
    """将指定账号提升为管理员，拥有全部权限（幂等）。"""
    return _promote_users(db, ADMIN_IDENTITIES, ROLE_ADMIN)


def ensure_transfer_user(db: Session) -> bool:
    """确保大博（或 user2 / 付款执行）具备确认转账所需的订单创建人角色（幂等）。"""
    return _promote_users(db, TRANSFER_IDENTITIES, ROLE_ORDER_CREATOR)


def sync_users(db: Session, initial_password: str) -> None:
    """首次启动时创建三个通用角色账号，不写入任何业务数据。"""
    if db.scalar(select(User.id).where(User.username.is_not(None))):
        ensure_admin_user(db)
        ensure_transfer_user(db)
        return

    active_ids: list[int] = []
    for username, name, role in INITIAL_USERS:
        user = db.scalar(select(User).where(User.name == name))
        if not user:
            user = User(
                username=username,
                name=name,
                password_hash=hash_password(initial_password),
                role=role,
                must_change_password=True,
                active=True,
            )
            db.add(user)
        else:
            user.username = username
            user.password_hash = hash_password(initial_password)
            user.role = role
            user.must_change_password = True
            user.active = True
        db.flush()
        active_ids.append(user.id)

    for user in db.scalars(select(User)):
        user.active = user.id in active_ids
    db.commit()
    ensure_admin_user(db)
    ensure_transfer_user(db)
