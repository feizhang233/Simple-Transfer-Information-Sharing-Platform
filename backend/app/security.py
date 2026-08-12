from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
from datetime import datetime, timedelta
from typing import Annotated

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from .config import get_settings
from .database import get_db
from .models import AuthSession, User

ROLE_DRAFTER = "DRAFTER"
ROLE_ORDER_CREATOR = "ORDER_CREATOR"
ROLE_REVIEWER = "REVIEWER"
ROLE_ADMIN = "ADMIN"
ROLE_LABELS = {
    ROLE_DRAFTER: "草稿负责人",
    ROLE_ORDER_CREATOR: "订单创建人",
    ROLE_REVIEWER: "审核人",
    ROLE_ADMIN: "管理员",
}


def has_role(user: User, *roles: str) -> bool:
    """管理员拥有全部角色权限；其余用户仅匹配自身角色。"""
    if user.role == ROLE_ADMIN:
        return True
    return user.role in roles


def is_feizhang_user(user: User) -> bool:
    """识别 FEIZHANG 账号（用户名 feizhang 或显示名 FEIZHANG，大小写不敏感）。"""
    username = (user.username or "").strip().lower()
    name = (user.name or "").strip().upper()
    return username == "feizhang" or name == "FEIZHANG"


def can_edit_payment_record(user: User, status: str) -> bool:
    """未完成订单：所有就绪用户可编辑；已完成订单：仅 FEIZHANG 可编辑。"""
    if status != "COMPLETED":
        return True
    return is_feizhang_user(user)

bearer_scheme = HTTPBearer(auto_error=False)


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    derived = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=2**14, r=8, p=1, dklen=32)
    return "scrypt$16384$8$1$%s$%s" % (
        base64.urlsafe_b64encode(salt).decode("ascii"),
        base64.urlsafe_b64encode(derived).decode("ascii"),
    )


def verify_password(password: str, encoded: str | None) -> bool:
    if not encoded:
        return False
    try:
        algorithm, raw_n, raw_r, raw_p, raw_salt, raw_hash = encoded.split("$")
        if algorithm != "scrypt":
            return False
        salt = base64.urlsafe_b64decode(raw_salt.encode("ascii"))
        expected = base64.urlsafe_b64decode(raw_hash.encode("ascii"))
        actual = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=int(raw_n), r=int(raw_r), p=int(raw_p), dklen=len(expected))
        return hmac.compare_digest(actual, expected)
    except (TypeError, ValueError):
        return False


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def create_session(db: Session, user: User) -> str:
    settings = get_settings()
    token = secrets.token_urlsafe(32)
    session = AuthSession(
        user_id=user.id,
        token_hash=hash_token(token),
        expires_at=datetime.utcnow() + timedelta(hours=settings.session_ttl_hours),
    )
    db.add(session)
    db.flush()
    return token


def revoke_user_sessions(db: Session, user_id: int) -> None:
    db.execute(delete(AuthSession).where(AuthSession.user_id == user_id))


def get_current_user(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer_scheme)],
    db: Annotated[Session, Depends(get_db)],
) -> User:
    if not credentials or credentials.scheme.lower() != "bearer":
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "请先登录")
    session = db.scalar(
        select(AuthSession)
        .join(AuthSession.user)
        .where(AuthSession.token_hash == hash_token(credentials.credentials), AuthSession.expires_at > datetime.utcnow())
    )
    if not session or not session.user.active:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "登录已失效，请重新登录")
    return session.user


CurrentUser = Annotated[User, Depends(get_current_user)]


def require_password_changed(current_user: CurrentUser) -> User:
    if current_user.must_change_password:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "请先在个人设置中修改初始密码")
    return current_user


ReadyUser = Annotated[User, Depends(require_password_changed)]


def require_roles(*roles: str):
    def dependency(current_user: CurrentUser) -> User:
        if current_user.must_change_password:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "请先在个人设置中修改初始密码")
        if not has_role(current_user, *roles):
            allowed = "、".join(ROLE_LABELS.get(role, role) for role in roles)
            raise HTTPException(status.HTTP_403_FORBIDDEN, f"此操作仅限{allowed}或管理员")
        return current_user

    return dependency
