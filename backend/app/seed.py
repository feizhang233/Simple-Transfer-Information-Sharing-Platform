from sqlalchemy import select
from sqlalchemy.orm import Session

from .models import User
from .security import ROLE_DRAFTER, ROLE_ORDER_CREATOR, ROLE_REVIEWER, hash_password

INITIAL_USERS = (
    ("user1", "财务录入", ROLE_DRAFTER),
    ("user2", "付款执行", ROLE_ORDER_CREATOR),
    ("user3", "复核审批", ROLE_REVIEWER),
)


def sync_users(db: Session, initial_password: str) -> None:
    """首次启动时创建三个通用角色账号，不写入任何业务数据。"""
    if db.scalar(select(User.id).where(User.username.is_not(None))):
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
