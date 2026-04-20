from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from typing import Any
from urllib.parse import urljoin
from uuid import uuid4

import httpx
from fastapi import HTTPException

from app.core.config import Settings
from app.schemas.common import CountdownCard, RelationshipCounter


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def json_ready(value: Any) -> Any:
    if isinstance(value, datetime):
        return value.isoformat()
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, list):
        return [json_ready(item) for item in value]
    if isinstance(value, dict):
        return {key: json_ready(item) for key, item in value.items()}
    return value


class SupabaseStore:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.base_url = settings.supabase_url.rstrip("/")
        self.rest_url = f"{self.base_url}/rest/v1"
        self.auth_url = f"{self.base_url}/auth/v1"
        self.storage_url = f"{self.base_url}/storage/v1"
        self.timeout = settings.supabase_timeout_seconds
        self.client = httpx.Client(timeout=self.timeout)

    def _service_headers(self, *, prefer: str | None = None, extra: dict[str, str] | None = None) -> dict[str, str]:
        headers = {
            "apikey": self.settings.supabase_service_role_key,
            "Authorization": f"Bearer {self.settings.supabase_service_role_key}",
        }
        if prefer:
            headers["Prefer"] = prefer
        if extra:
            headers.update(extra)
        return headers

    def _anon_headers(self, access_token: str) -> dict[str, str]:
        return {
            "apikey": self.settings.supabase_anon_key,
            "Authorization": f"Bearer {access_token}",
        }

    def _request(
        self,
        method: str,
        url: str,
        *,
        headers: dict[str, str],
        params: dict[str, Any] | None = None,
        json: Any | None = None,
        allow_404: bool = False,
    ) -> Any:
        response = self.client.request(method, url, headers=headers, params=params, json=json)
        if allow_404 and response.status_code in {404, 406}:
            return None
        if response.is_success:
            if not response.content:
                return None
            return response.json()

        detail = response.text
        if response.headers.get("content-type", "").startswith("application/json"):
            payload = response.json()
            detail = payload.get("message") or payload.get("error_description") or payload.get("msg") or detail
        raise HTTPException(status_code=response.status_code, detail=detail)

    def _table_url(self, table: str) -> str:
        return f"{self.rest_url}/{table}"

    def _get_one(self, table: str, *, filters: dict[str, Any], select: str = "*") -> dict[str, Any]:
        data = self._request(
            "GET",
            self._table_url(table),
            headers=self._service_headers(extra={"Accept": "application/vnd.pgrst.object+json"}),
            params={"select": select, **filters},
            allow_404=True,
        )
        if not data:
            raise HTTPException(status_code=404, detail=f"{table} record not found.")
        return data

    def _get_many(self, table: str, *, filters: dict[str, Any] | None = None, select: str = "*") -> list[dict[str, Any]]:
        data = self._request(
            "GET",
            self._table_url(table),
            headers=self._service_headers(),
            params={"select": select, **(filters or {})},
        )
        return data or []

    def _insert_one(
        self,
        table: str,
        payload: dict[str, Any],
        *,
        select: str = "*",
        on_conflict: str | None = None,
        upsert: bool = False,
    ) -> dict[str, Any]:
        prefer = "return=representation"
        if upsert:
            prefer = "resolution=merge-duplicates,return=representation"
        params = {"select": select}
        if on_conflict:
            params["on_conflict"] = on_conflict
        data = self._request(
            "POST",
            self._table_url(table),
            headers=self._service_headers(
                prefer=prefer,
                extra={"Accept": "application/vnd.pgrst.object+json"},
            ),
            params=params,
            json=json_ready(payload),
        )
        if isinstance(data, list):
            return data[0]
        return data

    def _insert_many(self, table: str, payload: list[dict[str, Any]], *, select: str = "*") -> list[dict[str, Any]]:
        data = self._request(
            "POST",
            self._table_url(table),
            headers=self._service_headers(prefer="return=representation"),
            params={"select": select},
            json=json_ready(payload),
        )
        return data or []

    def _patch_one(
        self,
        table: str,
        *,
        filters: dict[str, Any],
        payload: dict[str, Any],
        select: str = "*",
    ) -> dict[str, Any]:
        data = self._request(
            "PATCH",
            self._table_url(table),
            headers=self._service_headers(
                prefer="return=representation",
                extra={"Accept": "application/vnd.pgrst.object+json"},
            ),
            params={"select": select, **filters},
            json=json_ready(payload),
        )
        if isinstance(data, list):
            return data[0]
        return data

    def verify_access_token(self, access_token: str) -> dict[str, Any]:
        return self._request(
            "GET",
            f"{self.auth_url}/user",
            headers=self._anon_headers(access_token),
        )

    def ensure_profile(
        self, user_id: str, email: str | None = None, full_name: str | None = None
    ) -> dict[str, Any]:
        existing = self._request(
            "GET",
            self._table_url("profiles"),
            headers=self._service_headers(extra={"Accept": "application/vnd.pgrst.object+json"}),
            params={"select": "*", "id": f"eq.{user_id}"},
            allow_404=True,
        )
        if not existing:
            return self._insert_one(
                "profiles",
                {
                    "id": user_id,
                    "email": email,
                    "full_name": full_name,
                },
            )

        patch_payload: dict[str, Any] = {}
        if email and existing.get("email") != email:
            patch_payload["email"] = email
        if full_name and existing.get("full_name") != full_name:
            patch_payload["full_name"] = full_name
        if patch_payload:
            return self._patch_one("profiles", filters={"id": f"eq.{user_id}"}, payload=patch_payload)
        return existing

    def get_profile(self, user_id: str) -> dict[str, Any]:
        return self._get_one("profiles", filters={"id": f"eq.{user_id}"})

    def update_profile(self, user_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        return self._patch_one("profiles", filters={"id": f"eq.{user_id}"}, payload=payload)

    def register_device(self, user_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        existing = self._request(
            "GET",
            self._table_url("device_tokens"),
            headers=self._service_headers(extra={"Accept": "application/vnd.pgrst.object+json"}),
            params={"select": "*", "token": f"eq.{payload['token']}"},
            allow_404=True,
        )
        persisted = {"profile_id": user_id, **payload}
        if existing:
            return self._patch_one(
                "device_tokens",
                filters={"id": f"eq.{existing['id']}"},
                payload=persisted,
            )
        return self._insert_one("device_tokens", persisted)

    def get_active_couple_id(self, user_id: str) -> str | None:
        memberships = self._get_many(
            "couple_members",
            filters={"profile_id": f"eq.{user_id}", "left_at": "is.null"},
            select="couple_id",
        )
        if not memberships:
            return None

        for membership in memberships:
            couple = self._request(
                "GET",
                self._table_url("couples"),
                headers=self._service_headers(extra={"Accept": "application/vnd.pgrst.object+json"}),
                params={"select": "id,status", "id": f"eq.{membership['couple_id']}", "status": "eq.active"},
                allow_404=True,
            )
            if couple:
                return couple["id"]
        return None

    def _get_partner_id(self, couple_id: str, user_id: str) -> str | None:
        members = self._get_many(
            "couple_members",
            filters={"couple_id": f"eq.{couple_id}", "left_at": "is.null", "profile_id": f"neq.{user_id}"},
            select="profile_id",
        )
        return members[0]["profile_id"] if members else None

    def _get_profiles_by_ids(self, profile_ids: list[str]) -> list[dict[str, Any]]:
        if not profile_ids:
            return []
        id_list = ",".join(profile_ids)
        return self._get_many("profiles", filters={"id": f"in.({id_list})"})

    def get_couple(self, user_id: str) -> dict[str, Any]:
        couple_id = self.get_active_couple_id(user_id)
        if not couple_id:
            raise HTTPException(status_code=404, detail="Active couple not found.")

        couple = self._get_one("couples", filters={"id": f"eq.{couple_id}"})
        members = self._get_many(
            "couple_members",
            filters={"couple_id": f"eq.{couple_id}", "left_at": "is.null"},
            select="profile_id",
        )
        profiles = self._get_profiles_by_ids([member["profile_id"] for member in members])
        return {**couple, "members": profiles}

    def create_pair_invite(self, user_id: str, invitee_email: str) -> dict[str, Any]:
        if self.get_active_couple_id(user_id):
            raise HTTPException(status_code=400, detail="User already belongs to an active couple.")
        invite = {
            "code": uuid4().hex[:6].upper(),
            "created_by_profile_id": user_id,
            "invitee_email": invitee_email.lower().strip(),
            "expires_at": (utcnow() + timedelta(hours=self.settings.invite_ttl_hours)).isoformat(),
        }
        return self._insert_one("pair_invites", invite)

    def recover_pair_invite(self, email: str) -> dict[str, Any]:
        normalized = email.lower().strip()
        invite = self._request(
            "GET",
            self._table_url("pair_invites"),
            headers=self._service_headers(extra={"Accept": "application/vnd.pgrst.object+json"}),
            params={
                "select": "code,expires_at",
                "invitee_email": f"eq.{normalized}",
                "accepted_by_profile_id": "is.null",
                "expires_at": f"gte.{utcnow().isoformat()}",
                "order": "created_at.desc",
                "limit": "1",
            },
            allow_404=True,
        )
        if not invite:
            raise HTTPException(status_code=404, detail="No active invite found for this email.")
        return {"code": invite["code"], "expires_at": invite["expires_at"]}

    def redeem_pair_invite(self, user_id: str, code: str) -> dict[str, Any]:
        if self.get_active_couple_id(user_id):
            raise HTTPException(status_code=400, detail="Invitee already belongs to an active couple.")

        invite = self._request(
            "GET",
            self._table_url("pair_invites"),
            headers=self._service_headers(extra={"Accept": "application/vnd.pgrst.object+json"}),
            params={"select": "*", "code": f"eq.{code.upper()}"},
            allow_404=True,
        )
        if not invite:
            raise HTTPException(status_code=404, detail="Invite code not found.")
        if invite.get("accepted_by_profile_id"):
            raise HTTPException(status_code=400, detail="Invite code already used.")
        if datetime.fromisoformat(invite["expires_at"].replace("Z", "+00:00")) < utcnow():
            raise HTTPException(status_code=400, detail="Invite code expired.")
        if invite["created_by_profile_id"] == user_id:
            raise HTTPException(status_code=400, detail="You cannot redeem your own invite.")
        if self.get_active_couple_id(invite["created_by_profile_id"]):
            raise HTTPException(status_code=400, detail="Invite creator already matched with someone else.")

        couple = self._insert_one("couples", {"status": "active"})
        self._insert_many(
            "couple_members",
            [
                {"couple_id": couple["id"], "profile_id": invite["created_by_profile_id"]},
                {"couple_id": couple["id"], "profile_id": user_id},
            ],
            select="id,couple_id,profile_id",
        )
        self._patch_one(
            "pair_invites",
            filters={"id": f"eq.{invite['id']}"},
            payload={
                "accepted_by_profile_id": user_id,
                "accepted_at": utcnow().isoformat(),
            },
        )
        return self.get_couple(user_id)

    def update_couple(self, user_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        couple_id = self.get_active_couple_id(user_id)
        if not couple_id:
            raise HTTPException(status_code=404, detail="Active couple not found.")
        self._patch_one("couples", filters={"id": f"eq.{couple_id}"}, payload=payload)
        return self.get_couple(user_id)

    def _normalize_memory(
        self, row: dict[str, Any], media: list[dict[str, Any]], comments: list[dict[str, Any]]
    ) -> dict[str, Any]:
        memory_id = row["id"]
        return {
            "id": memory_id,
            "couple_id": row["couple_id"],
            "author_id": row["author_profile_id"],
            "text": row.get("body"),
            "happened_at": row["happened_at"],
            "latitude": row.get("latitude"),
            "longitude": row.get("longitude"),
            "media": [
                {
                    "id": item["id"],
                    "storage_path": item["storage_path"],
                    "media_type": item["media_type"],
                    "thumbnail_path": item.get("thumbnail_path"),
                    "url": self._create_signed_url(item["storage_path"]),
                    "thumbnail_url": self._create_signed_url(item.get("thumbnail_path")),
                    "created_at": item["created_at"],
                }
                for item in media
                if item["memory_id"] == memory_id
            ],
            "comments": [
                {
                    "id": item["id"],
                    "memory_id": item["memory_id"],
                    "author_id": item["author_profile_id"],
                    "body": item["body"],
                    "created_at": item["created_at"],
                }
                for item in comments
                if item["memory_id"] == memory_id
            ],
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
        }

    def _memory_related(self, memory_ids: list[str]) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
        if not memory_ids:
            return [], []
        in_filter = ",".join(memory_ids)
        media = self._get_many("memory_media", filters={"memory_id": f"in.({in_filter})"})
        comments = self._get_many(
            "memory_comments",
            filters={"memory_id": f"in.({in_filter})", "order": "created_at.asc"},
        )
        return media, comments

    def create_memory(self, user_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        couple_id = self.get_active_couple_id(user_id)
        if not couple_id:
            raise HTTPException(status_code=400, detail="Pair with someone before posting memories.")
        if not payload.get("text") and not payload.get("media"):
            raise HTTPException(status_code=400, detail="A memory needs text or at least one media item.")

        memory = self._insert_one(
            "memories",
            {
                "couple_id": couple_id,
                "author_profile_id": user_id,
                "body": payload.get("text"),
                "happened_at": payload.get("happened_at") or utcnow().isoformat(),
                "latitude": payload.get("latitude"),
                "longitude": payload.get("longitude"),
            },
        )
        media_payload = [
            {
                "memory_id": memory["id"],
                "storage_path": item["storage_path"],
                "media_type": item["media_type"],
                "thumbnail_path": item.get("thumbnail_path"),
            }
            for item in payload.get("media", [])
        ]
        if media_payload:
            self._insert_many("memory_media", media_payload)
        return self.get_memory(user_id, memory["id"])

    def list_memories(self, user_id: str, limit: int, offset: int) -> list[dict[str, Any]]:
        couple_id = self.get_active_couple_id(user_id)
        if not couple_id:
            return []
        rows = self._get_many(
            "memories",
            filters={
                "couple_id": f"eq.{couple_id}",
                "order": "happened_at.desc",
                "limit": str(limit),
                "offset": str(offset),
            },
        )
        memory_ids = [row["id"] for row in rows]
        media, comments = self._memory_related(memory_ids)
        return [self._normalize_memory(row, media, comments) for row in rows]

    def get_memory(self, user_id: str, memory_id: str) -> dict[str, Any]:
        row = self._get_one("memories", filters={"id": f"eq.{memory_id}"})
        if row["couple_id"] != self.get_active_couple_id(user_id):
            raise HTTPException(status_code=403, detail="You cannot access this memory.")
        media, comments = self._memory_related([memory_id])
        return self._normalize_memory(row, media, comments)

    def delete_memory(self, memory_id: str, couple_id: str) -> bool:
        deleted = self._request(
            "DELETE",
            self._table_url("memories"),
            headers=self._service_headers(prefer="return=representation"),
            params={"id": f"eq.{memory_id}", "couple_id": f"eq.{couple_id}"},
        )
        return bool(deleted)

    def add_comment(self, user_id: str, memory_id: str, body: str) -> dict[str, Any]:
        self.get_memory(user_id, memory_id)
        comment = self._insert_one(
            "memory_comments",
            {
                "memory_id": memory_id,
                "author_profile_id": user_id,
                "body": body,
            },
        )
        return {
            "id": comment["id"],
            "memory_id": comment["memory_id"],
            "author_id": comment["author_profile_id"],
            "body": comment["body"],
            "created_at": comment["created_at"],
        }

    def add_memory_media(
        self, user_id: str, memory_id: str, media: list[dict[str, Any]]
    ) -> dict[str, Any]:
        self.get_memory(user_id, memory_id)  # access check + 403/404
        payload = [
            {
                "memory_id": memory_id,
                "storage_path": item["storage_path"],
                "media_type": item["media_type"],
                "thumbnail_path": item.get("thumbnail_path"),
            }
            for item in media
        ]
        self._insert_many("memory_media", payload)
        return self.get_memory(user_id, memory_id)

    def delete_memory_media(self, user_id: str, memory_id: str, media_id: str) -> dict[str, Any]:
        self.get_memory(user_id, memory_id)
        self._request(
            "DELETE",
            self._table_url("memory_media"),
            headers=self._service_headers(),
            params={"id": f"eq.{media_id}", "memory_id": f"eq.{memory_id}"},
        )
        return {"message": "Media deleted."}

    def memories_map(self, user_id: str) -> list[dict[str, Any]]:
        couple_id = self.get_active_couple_id(user_id)
        if not couple_id:
            return []
        rows = self._get_many(
            "memories",
            filters={
                "couple_id": f"eq.{couple_id}",
                "latitude": "not.is.null",
                "longitude": "not.is.null",
                "order": "happened_at.desc",
            },
            select="id,body,happened_at,latitude,longitude",
        )
        return [
            {
                "memory_id": row["id"],
                "latitude": row["latitude"],
                "longitude": row["longitude"],
                "caption": row.get("body"),
                "happened_at": row["happened_at"],
            }
            for row in rows
        ]

    def _bucket_for_folder(self, folder: str) -> str:
        mapping = {
            "memories": self.settings.storage_bucket_memories,
            "avatars": self.settings.storage_bucket_avatars,
            "capsules": self.settings.storage_bucket_capsules,
            "bucket-proofs": self.settings.storage_bucket_bucket_proofs,
        }
        return mapping[folder]

    def _create_signed_url(self, storage_path: str | None, expires_in: int = 3600) -> str | None:
        if not storage_path:
            return None
        bucket, _, object_path = storage_path.partition("/")
        if not bucket or not object_path:
            return None
        try:
            resp = self._request(
                "POST",
                f"{self.storage_url}/object/sign/{bucket}/{object_path}",
                headers=self._service_headers(),
                json={"expiresIn": expires_in},
            )
        except HTTPException:
            return None
        if not resp:
            return None
        signed_path = resp.get("signedURL") or resp.get("signedUrl") or resp.get("signed_url")
        if not signed_path:
            return None
        if signed_path.startswith("http"):
            return signed_path
        relative = signed_path.lstrip("/")
        return urljoin(f"{self.storage_url}/", relative)

    def create_upload_presign(self, user_id: str, file_name: str, folder: str) -> dict[str, Any]:
        bucket = self._bucket_for_folder(folder)
        couple_id = self.get_active_couple_id(user_id) or user_id
        object_path = f"{couple_id}/{uuid4()}-{file_name}"
        response = self._request(
            "POST",
            f"{self.storage_url}/object/upload/sign/{bucket}/{object_path}",
            headers=self._service_headers(),
            json={},
        )
        signed_url = response.get("signedURL") or response.get("signedUrl") or response.get("url") or ""
        token = response.get("token")
        if signed_url.startswith("http"):
            upload_url = signed_url
        else:
            relative = signed_url.lstrip("/")
            upload_url = urljoin(f"{self.storage_url}/", relative)
        if not token and "token=" in upload_url:
            token = upload_url.split("token=", 1)[1].split("&", 1)[0]
        return {
            "upload_url": upload_url,
            "storage_path": f"{bucket}/{object_path}",
            "bucket": bucket,
            "token": token,
            "expires_in_seconds": 900,
        }

    def get_today_question(self, user_id: str) -> dict[str, Any]:
        couple_id = self.get_active_couple_id(user_id)
        if not couple_id:
            raise HTTPException(status_code=404, detail="Active couple not found.")
        today = date.today().isoformat()
        instance = self._request(
            "GET",
            self._table_url("daily_question_instances"),
            headers=self._service_headers(extra={"Accept": "application/vnd.pgrst.object+json"}),
            params={"select": "id,prompt_id,prompt_date", "couple_id": f"eq.{couple_id}", "prompt_date": f"eq.{today}"},
            allow_404=True,
        )
        if not instance:
            raise HTTPException(status_code=404, detail="Daily question not assigned yet.")
        prompt = self._get_one("daily_question_prompts", filters={"id": f"eq.{instance['prompt_id']}"})
        answers = self._get_many("daily_question_answers", filters={"instance_id": f"eq.{instance['id']}"})
        partner_id = self._get_partner_id(couple_id, user_id)
        return {
            "instance_id": instance["id"],
            "prompt": prompt["prompt"],
            "prompt_date": instance["prompt_date"],
            "answered_by_me": any(answer["profile_id"] == user_id for answer in answers),
            "answered_by_partner": any(answer["profile_id"] == partner_id for answer in answers) if partner_id else False,
        }

    def answer_daily_question(self, user_id: str, instance_id: str, answer: str) -> None:
        instance = self._get_one("daily_question_instances", filters={"id": f"eq.{instance_id}"})
        if instance["couple_id"] != self.get_active_couple_id(user_id):
            raise HTTPException(status_code=403, detail="You cannot answer this question.")
        existing = self._request(
            "GET",
            self._table_url("daily_question_answers"),
            headers=self._service_headers(extra={"Accept": "application/vnd.pgrst.object+json"}),
            params={"select": "*", "instance_id": f"eq.{instance_id}", "profile_id": f"eq.{user_id}"},
            allow_404=True,
        )
        if existing:
            self._patch_one(
                "daily_question_answers",
                filters={"id": f"eq.{existing['id']}"},
                payload={"answer": answer},
            )
            return
        self._insert_one(
            "daily_question_answers",
            {"instance_id": instance_id, "profile_id": user_id, "answer": answer},
        )

    def get_daily_results(self, user_id: str, instance_id: str) -> dict[str, Any]:
        instance = self._get_one("daily_question_instances", filters={"id": f"eq.{instance_id}"})
        if instance["couple_id"] != self.get_active_couple_id(user_id):
            raise HTTPException(status_code=403, detail="You cannot access these results.")
        prompt = self._get_one("daily_question_prompts", filters={"id": f"eq.{instance['prompt_id']}"})
        answers = self._get_many("daily_question_answers", filters={"instance_id": f"eq.{instance_id}"})
        reveal = len(answers) >= 2
        partner_id = self._get_partner_id(instance["couple_id"], user_id)
        my_answer = next((item["answer"] for item in answers if item["profile_id"] == user_id), None)
        partner_answer = next((item["answer"] for item in answers if item["profile_id"] == partner_id), None)
        return {
            "instance_id": instance_id,
            "prompt": prompt["prompt"],
            "reveal": reveal,
            "my_answer": my_answer,
            "partner_answer": partner_answer if reveal else None,
        }

    def _normalize_bucket_item(self, item: dict[str, Any], completion: dict[str, Any] | None) -> dict[str, Any]:
        return {
            "id": item["id"],
            "couple_id": item["couple_id"],
            "type": item["type"],
            "title": item["title"],
            "description": item.get("description"),
            "target_date": item.get("target_date"),
            "status": item["status"],
            "created_by": item["created_by_profile_id"],
            "proof_memory_id": completion["proof_memory_id"] if completion else None,
            "completed_at": completion["completed_at"] if completion else None,
            "created_at": item["created_at"],
            "updated_at": item["updated_at"],
        }

    def list_bucket_items(self, user_id: str) -> list[dict[str, Any]]:
        couple_id = self.get_active_couple_id(user_id)
        if not couple_id:
            return []
        items = self._get_many(
            "bucket_list_items",
            filters={"couple_id": f"eq.{couple_id}", "order": "created_at.desc"},
        )
        if not items:
            return []
        completions = self._get_many(
            "bucket_list_completions",
            filters={"bucket_item_id": f"in.({','.join(item['id'] for item in items)})"},
        )
        by_item = {completion["bucket_item_id"]: completion for completion in completions}
        return [self._normalize_bucket_item(item, by_item.get(item["id"])) for item in items]

    def create_bucket_item(self, user_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        couple_id = self.get_active_couple_id(user_id)
        if not couple_id:
            raise HTTPException(status_code=400, detail="Pair with someone before creating bucket items.")
        item = self._insert_one(
            "bucket_list_items",
            {
                "couple_id": couple_id,
                "created_by_profile_id": user_id,
                "type": payload["type"],
                "title": payload["title"],
                "description": payload.get("description"),
                "target_date": payload.get("target_date"),
            },
        )
        return self._normalize_bucket_item(item, None)

    def update_bucket_item(self, user_id: str, item_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        item = self._get_one("bucket_list_items", filters={"id": f"eq.{item_id}"})
        if item["couple_id"] != self.get_active_couple_id(user_id):
            raise HTTPException(status_code=403, detail="You cannot update this bucket item.")
        updated = self._patch_one("bucket_list_items", filters={"id": f"eq.{item_id}"}, payload=payload)
        completions = self._get_many("bucket_list_completions", filters={"bucket_item_id": f"eq.{item_id}"})
        return self._normalize_bucket_item(updated, completions[0] if completions else None)

    def complete_bucket_item(self, user_id: str, item_id: str, proof_memory_id: str) -> dict[str, Any]:
        item = self._get_one("bucket_list_items", filters={"id": f"eq.{item_id}"})
        if item["couple_id"] != self.get_active_couple_id(user_id):
            raise HTTPException(status_code=403, detail="You cannot update this bucket item.")
        memory = self.get_memory(user_id, proof_memory_id)
        if not any(media["media_type"] == "photo" for media in memory["media"]):
            raise HTTPException(status_code=400, detail="Completing a bucket item requires a proof photo.")
        completion = self._insert_one(
            "bucket_list_completions",
            {
                "bucket_item_id": item_id,
                "completed_by_profile_id": user_id,
                "proof_memory_id": proof_memory_id,
            },
        )
        updated = self._get_one("bucket_list_items", filters={"id": f"eq.{item_id}"})
        return self._normalize_bucket_item(updated, completion)

    def delete_bucket_item(self, user_id: str, item_id: str) -> None:
        item = self._get_one("bucket_list_items", filters={"id": f"eq.{item_id}"})
        if item["couple_id"] != self.get_active_couple_id(user_id):
            raise HTTPException(status_code=403, detail="You cannot delete this bucket item.")
        self._request(
            "DELETE",
            self._table_url("bucket_list_items"),
            headers=self._service_headers(),
            params={"id": f"eq.{item_id}"},
        )

    def list_special_dates(self, user_id: str) -> list[dict[str, Any]]:
        couple_id = self.get_active_couple_id(user_id)
        if not couple_id:
            return []
        return self._get_many(
            "special_dates",
            filters={"couple_id": f"eq.{couple_id}", "order": "event_date.asc"},
        )

    def create_special_date(self, user_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        couple_id = self.get_active_couple_id(user_id)
        if not couple_id:
            raise HTTPException(status_code=400, detail="Pair with someone before adding special dates.")
        return self._insert_one("special_dates", {"couple_id": couple_id, **payload})

    def update_special_date(self, user_id: str, date_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        couple_id = self.get_active_couple_id(user_id)
        sd = self._get_one("special_dates", filters={"id": f"eq.{date_id}"})
        if sd["couple_id"] != couple_id:
            raise HTTPException(status_code=404, detail="Special date not found.")
        return self._patch_one("special_dates", filters={"id": f"eq.{date_id}"}, payload=payload)

    def delete_special_date(self, user_id: str, date_id: str) -> None:
        couple_id = self.get_active_couple_id(user_id)
        sd = self._get_one("special_dates", filters={"id": f"eq.{date_id}"})
        if sd["couple_id"] != couple_id:
            raise HTTPException(status_code=404, detail="Special date not found.")
        self._request(
            "DELETE",
            self._table_url("special_dates"),
            headers=self._service_headers(),
            params={"id": f"eq.{date_id}"},
        )

    def _normalize_capsule(self, capsule: dict[str, Any], *, include_payload: bool) -> dict[str, Any]:
        status = capsule["status"]
        if status == "locked" and datetime.fromisoformat(capsule["open_at"].replace("Z", "+00:00")) <= utcnow():
            status = "available"
        return {
            "id": capsule["id"],
            "title": capsule["title"],
            "open_at": capsule["open_at"],
            "status": status,
            "media_path": capsule.get("media_path"),
            "unlocked_payload": capsule["encrypted_payload"] if include_payload and status != "locked" else None,
            "created_at": capsule["created_at"],
        }

    def create_future_capsule(self, user_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        couple_id = self.get_active_couple_id(user_id)
        if not couple_id:
            raise HTTPException(status_code=400, detail="Pair with someone before creating capsules.")
        capsule = self._insert_one(
            "future_capsules",
            {
                "couple_id": couple_id,
                "created_by_profile_id": user_id,
                **payload,
            },
        )
        return self._normalize_capsule(capsule, include_payload=False)

    def list_future_capsules(self, user_id: str) -> list[dict[str, Any]]:
        couple_id = self.get_active_couple_id(user_id)
        if not couple_id:
            return []
        capsules = self._get_many(
            "future_capsules",
            filters={"couple_id": f"eq.{couple_id}", "order": "open_at.asc"},
        )
        return [self._normalize_capsule(capsule, include_payload=False) for capsule in capsules]

    def unlock_future_capsule(self, user_id: str, capsule_id: str) -> dict[str, Any]:
        capsule = self._get_one("future_capsules", filters={"id": f"eq.{capsule_id}"})
        if capsule["couple_id"] != self.get_active_couple_id(user_id):
            raise HTTPException(status_code=403, detail="You cannot unlock this capsule.")
        if datetime.fromisoformat(capsule["open_at"].replace("Z", "+00:00")) > utcnow():
            raise HTTPException(status_code=400, detail="Capsule is still locked.")
        updated = self._patch_one(
            "future_capsules",
            filters={"id": f"eq.{capsule_id}"},
            payload={"status": "opened", "opened_at": utcnow().isoformat()},
        )
        return self._normalize_capsule(updated, include_payload=True)

    def create_nudge(self, user_id: str) -> dict[str, Any]:
        couple = self.get_couple(user_id)
        partner_ids = [member["id"] for member in couple["members"] if member["id"] != user_id]
        if not partner_ids:
            raise HTTPException(status_code=400, detail="A partner is required to send a nudge.")
        sender = next((m for m in couple["members"] if m["id"] == user_id), None)
        notification = self._insert_one(
            "notifications_log",
            {
                "couple_id": couple["id"],
                "recipient_profile_id": partner_ids[0],
                "type": "think_of_you",
                "title": "Seni düşünüyorum",
                "body": f"{(sender.get('full_name') if sender else None) or 'Partnerin'} seni düşünüyor.",
                "dedupe_key": f"nudge:{uuid4()}",
            },
        )
        return {
            "id": notification["id"],
            "type": notification["type"],
            "title": notification["title"],
            "body": notification["body"],
            "created_at": notification["created_at"],
        }

    def get_user_push_tokens(self, user_id: str) -> list[str]:
        devices = self._get_many(
            "device_tokens",
            filters={"profile_id": f"eq.{user_id}"},
            select="token",
        )
        return [device["token"] for device in devices]

    def build_dashboard(self, user_id: str) -> dict[str, Any]:
        couple = self.get_couple(user_id)
        couple_id = couple["id"]
        relationship_counter = None
        if couple.get("relationship_start_date"):
            start_date = date.fromisoformat(couple["relationship_start_date"])
            delta = utcnow() - datetime.combine(start_date, datetime.min.time(), tzinfo=timezone.utc)
            relationship_counter = RelationshipCounter(
                years=delta.days // 365,
                days=delta.days,
                hours=int(delta.total_seconds() // 3600),
            )

        special_dates = self._get_many(
            "special_dates",
            filters={"couple_id": f"eq.{couple_id}", "order": "event_date.asc"},
        )
        today = date.today()
        next_countdowns = [
            CountdownCard(
                title=item["title"],
                event_date=date.fromisoformat(item["event_date"]),
                days_until=(date.fromisoformat(item["event_date"]) - today).days,
                category=item["category"],
            )
            for item in special_dates
        ]
        next_countdowns.sort(key=lambda card: card.days_until)
        rows = self._get_many(
            "memories",
            filters={
                "couple_id": f"eq.{couple_id}",
                "order": "happened_at.desc",
                "limit": "1",
                "offset": "0",
            },
        )
        notifications = self._get_many(
            "notifications_log",
            filters={"recipient_profile_id": f"eq.{user_id}", "order": "created_at.desc", "limit": "5"},
        )
        return {
            "couple_id": couple_id,
            "relationship_counter": relationship_counter,
            "next_countdowns": next_countdowns[:5],
            "last_memory_preview": rows[0].get("body") if rows else None,
            "notifications": notifications,
        }
