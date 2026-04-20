from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from typing import Any, Protocol
from uuid import uuid4

from fastapi import HTTPException

from app.core.config import get_settings
from app.schemas.common import CountdownCard, RelationshipCounter


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def generate_id() -> str:
    return str(uuid4())


DAILY_PROMPTS = [
    "Ilk bulusmamizdan aklinda kalan en guzel detay ne?",
    "Bugun birlikte yapabilsek en cok ne yapmak isterdin?",
    "Bende en cok sevdigin davranis ne?",
    "Bir sonraki tatilde nereye gitmek istersin?",
    "Bu hafta birbirimiz icin neyi daha iyi yapabiliriz?",
    "Bizimle ilgili unutmak istemedigin bir ani hangisi?",
]


class StoreProtocol(Protocol):
    def verify_access_token(self, access_token: str) -> dict[str, Any]: ...

    def ensure_profile(
        self, user_id: str, email: str | None = None, full_name: str | None = None
    ) -> dict[str, Any]: ...

    def get_profile(self, user_id: str) -> dict[str, Any]: ...

    def update_profile(self, user_id: str, payload: dict[str, Any]) -> dict[str, Any]: ...

    def register_device(self, user_id: str, payload: dict[str, Any]) -> dict[str, Any]: ...

    def get_active_couple_id(self, user_id: str) -> str | None: ...

    def get_couple(self, user_id: str) -> dict[str, Any]: ...

    def create_pair_invite(self, user_id: str, invitee_email: str) -> dict[str, Any]: ...

    def redeem_pair_invite(self, user_id: str, code: str) -> dict[str, Any]: ...

    def recover_pair_invite(self, email: str) -> dict[str, Any]: ...

    def update_couple(self, user_id: str, payload: dict[str, Any]) -> dict[str, Any]: ...

    def create_memory(self, user_id: str, payload: dict[str, Any]) -> dict[str, Any]: ...

    def list_memories(self, user_id: str, limit: int, offset: int) -> list[dict[str, Any]]: ...

    def get_memory(self, user_id: str, memory_id: str) -> dict[str, Any]: ...

    def delete_memory(self, memory_id: str, couple_id: str) -> bool: ...

    def add_comment(self, user_id: str, memory_id: str, body: str) -> dict[str, Any]: ...

    def add_memory_media(self, user_id: str, memory_id: str, media: list[dict[str, Any]]) -> dict[str, Any]: ...

    def delete_memory_media(self, user_id: str, memory_id: str, media_id: str) -> dict[str, Any]: ...

    def memories_map(self, user_id: str) -> list[dict[str, Any]]: ...

    def create_upload_presign(self, user_id: str, file_name: str, folder: str) -> dict[str, Any]: ...

    def get_today_question(self, user_id: str) -> dict[str, Any]: ...

    def answer_daily_question(self, user_id: str, instance_id: str, answer: str) -> None: ...

    def get_daily_results(self, user_id: str, instance_id: str) -> dict[str, Any]: ...

    def list_bucket_items(self, user_id: str) -> list[dict[str, Any]]: ...

    def create_bucket_item(self, user_id: str, payload: dict[str, Any]) -> dict[str, Any]: ...

    def update_bucket_item(self, user_id: str, item_id: str, payload: dict[str, Any]) -> dict[str, Any]: ...

    def complete_bucket_item(self, user_id: str, item_id: str, proof_memory_id: str) -> dict[str, Any]: ...

    def delete_bucket_item(self, user_id: str, item_id: str) -> None: ...

    def list_special_dates(self, user_id: str) -> list[dict[str, Any]]: ...

    def create_special_date(self, user_id: str, payload: dict[str, Any]) -> dict[str, Any]: ...

    def update_special_date(self, user_id: str, date_id: str, payload: dict[str, Any]) -> dict[str, Any]: ...

    def delete_special_date(self, user_id: str, date_id: str) -> None: ...

    def create_future_capsule(self, user_id: str, payload: dict[str, Any]) -> dict[str, Any]: ...

    def list_future_capsules(self, user_id: str) -> list[dict[str, Any]]: ...

    def unlock_future_capsule(self, user_id: str, capsule_id: str) -> dict[str, Any]: ...

    def create_nudge(self, user_id: str) -> dict[str, Any]: ...

    def get_user_push_tokens(self, user_id: str) -> list[str]: ...

    def build_dashboard(self, user_id: str) -> dict[str, Any]: ...


@dataclass
class InMemoryStore:
    profiles: dict[str, dict[str, Any]]
    devices: dict[str, list[dict[str, Any]]]
    invites: dict[str, dict[str, Any]]
    couples: dict[str, dict[str, Any]]
    memories: dict[str, dict[str, Any]]
    daily_instances: dict[str, dict[str, Any]]
    daily_answers: dict[str, dict[str, Any]]
    bucket_items: dict[str, dict[str, Any]]
    special_dates: dict[str, dict[str, Any]]
    future_capsules: dict[str, dict[str, Any]]
    notifications: dict[str, list[dict[str, Any]]]

    def verify_access_token(self, access_token: str) -> dict[str, Any]:
        raise HTTPException(status_code=501, detail="Supabase auth is not configured.")

    def ensure_profile(
        self, user_id: str, email: str | None = None, full_name: str | None = None
    ) -> dict[str, Any]:
        if user_id not in self.profiles:
            now = utcnow()
            self.profiles[user_id] = {
                "id": user_id,
                "email": email,
                "full_name": full_name,
                "avatar_url": None,
                "timezone": "Europe/Istanbul",
                "notification_enabled": True,
                "created_at": now,
                "updated_at": now,
            }
        else:
            if email and not self.profiles[user_id]["email"]:
                self.profiles[user_id]["email"] = email
            if full_name and not self.profiles[user_id]["full_name"]:
                self.profiles[user_id]["full_name"] = full_name
            self.profiles[user_id]["updated_at"] = utcnow()
        return self.profiles[user_id]

    def get_profile(self, user_id: str) -> dict[str, Any]:
        profile = self.profiles.get(user_id)
        if not profile:
            raise HTTPException(status_code=404, detail="Profile not found.")
        return profile

    def update_profile(self, user_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        profile = self.get_profile(user_id)
        for key, value in payload.items():
            if value is not None:
                profile[key] = value
        profile["updated_at"] = utcnow()
        return profile

    def register_device(self, user_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        device = {
            "id": generate_id(),
            "token": payload["token"],
            "platform": payload["platform"],
            "app_version": payload.get("app_version"),
            "created_at": utcnow(),
        }
        self.devices.setdefault(user_id, [])
        self.devices[user_id] = [
            entry for entry in self.devices[user_id] if entry["token"] != device["token"]
        ]
        self.devices[user_id].append(device)
        return device

    def get_active_couple_id(self, user_id: str) -> str | None:
        for couple_id, couple in self.couples.items():
            if couple["status"] == "active" and user_id in couple["member_ids"]:
                return couple_id
        return None

    def get_couple(self, user_id: str) -> dict[str, Any]:
        couple_id = self.get_active_couple_id(user_id)
        if not couple_id:
            raise HTTPException(status_code=404, detail="Active couple not found.")
        couple = self.couples[couple_id]
        return {
            **couple,
            "members": [self.get_profile(member_id) for member_id in couple["member_ids"]],
        }

    def create_pair_invite(self, user_id: str, invitee_email: str) -> dict[str, Any]:
        if self.get_active_couple_id(user_id):
            raise HTTPException(status_code=400, detail="User already belongs to an active couple.")
        now = utcnow()
        invite = {
            "id": generate_id(),
            "code": uuid4().hex[:6].upper(),
            "created_by": user_id,
            "invitee_email": invitee_email.lower().strip(),
            "accepted_by": None,
            "created_at": now,
            "expires_at": now + timedelta(hours=get_settings().invite_ttl_hours),
        }
        self.invites[invite["id"]] = invite
        return invite

    def recover_pair_invite(self, email: str) -> dict[str, Any]:
        normalized = email.lower().strip()
        invite = next(
            (
                entry
                for entry in self.invites.values()
                if entry.get("invitee_email") == normalized
                and not entry["accepted_by"]
                and entry["expires_at"] >= utcnow()
            ),
            None,
        )
        if not invite:
            raise HTTPException(status_code=404, detail="No active invite found for this email.")
        return {"code": invite["code"], "expires_at": invite["expires_at"]}

    def redeem_pair_invite(self, user_id: str, code: str) -> dict[str, Any]:
        if self.get_active_couple_id(user_id):
            raise HTTPException(status_code=400, detail="Invitee already belongs to an active couple.")
        invite = next((entry for entry in self.invites.values() if entry["code"] == code.upper()), None)
        if not invite:
            raise HTTPException(status_code=404, detail="Invite code not found.")
        if invite["accepted_by"]:
            raise HTTPException(status_code=400, detail="Invite code already used.")
        if invite["expires_at"] < utcnow():
            raise HTTPException(status_code=400, detail="Invite code expired.")
        if invite["created_by"] == user_id:
            raise HTTPException(status_code=400, detail="You cannot redeem your own invite.")
        if self.get_active_couple_id(invite["created_by"]):
            raise HTTPException(status_code=400, detail="Invite creator already matched with someone else.")

        now = utcnow()
        couple_id = generate_id()
        self.couples[couple_id] = {
            "id": couple_id,
            "status": "active",
            "relationship_start_date": None,
            "member_ids": [invite["created_by"], user_id],
            "created_at": now,
            "updated_at": now,
        }
        invite["accepted_by"] = user_id
        invite["accepted_at"] = now
        return self.get_couple(user_id)

    def update_couple(self, user_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        couple_id = self.get_active_couple_id(user_id)
        if not couple_id:
            raise HTTPException(status_code=404, detail="Active couple not found.")
        couple = self.couples[couple_id]
        for key, value in payload.items():
            if value is not None:
                couple[key] = value
        couple["updated_at"] = utcnow()
        return self.get_couple(user_id)

    def create_memory(self, user_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        couple_id = self.get_active_couple_id(user_id)
        if not couple_id:
            raise HTTPException(status_code=400, detail="Pair with someone before posting memories.")
        if not payload.get("text") and not payload.get("media"):
            raise HTTPException(status_code=400, detail="A memory needs text or at least one media item.")

        now = utcnow()
        memory_id = generate_id()
        media = [
            {
                "id": generate_id(),
                "storage_path": item["storage_path"],
                "media_type": item["media_type"],
                "thumbnail_path": item.get("thumbnail_path"),
                "url": item["storage_path"],
                "thumbnail_url": item.get("thumbnail_path"),
                "created_at": now,
            }
            for item in payload.get("media", [])
        ]
        memory = {
            "id": memory_id,
            "couple_id": couple_id,
            "author_id": user_id,
            "text": payload.get("text"),
            "happened_at": payload.get("happened_at") or now,
            "latitude": payload.get("latitude"),
            "longitude": payload.get("longitude"),
            "media": media,
            "comments": [],
            "created_at": now,
            "updated_at": now,
        }
        self.memories[memory_id] = memory
        return memory

    def _ensure_memory_access(self, user_id: str, memory_id: str) -> dict[str, Any]:
        memory = self.memories.get(memory_id)
        if not memory:
            raise HTTPException(status_code=404, detail="Memory not found.")
        if memory["couple_id"] != self.get_active_couple_id(user_id):
            raise HTTPException(status_code=403, detail="You cannot access this memory.")
        return memory

    def list_memories(self, user_id: str, limit: int, offset: int) -> list[dict[str, Any]]:
        couple_id = self.get_active_couple_id(user_id)
        if not couple_id:
            return []
        memories = [item for item in self.memories.values() if item["couple_id"] == couple_id]
        memories.sort(key=lambda item: item["happened_at"], reverse=True)
        return memories[offset : offset + limit]

    def get_memory(self, user_id: str, memory_id: str) -> dict[str, Any]:
        return self._ensure_memory_access(user_id, memory_id)

    def delete_memory(self, memory_id: str, couple_id: str) -> bool:
        memory = self.memories.get(memory_id)
        if not memory or memory["couple_id"] != couple_id:
            return False
        del self.memories[memory_id]
        return True

    def add_comment(self, user_id: str, memory_id: str, body: str) -> dict[str, Any]:
        memory = self._ensure_memory_access(user_id, memory_id)
        comment = {
            "id": generate_id(),
            "memory_id": memory_id,
            "author_id": user_id,
            "body": body,
            "created_at": utcnow(),
        }
        memory["comments"].append(comment)
        memory["updated_at"] = utcnow()
        return comment

    def add_memory_media(
        self, user_id: str, memory_id: str, media: list[dict[str, Any]]
    ) -> dict[str, Any]:
        memory = self._ensure_memory_access(user_id, memory_id)
        now = utcnow()
        for item in media:
            memory["media"].append(
                {
                    "id": generate_id(),
                    "storage_path": item["storage_path"],
                    "media_type": item["media_type"],
                    "thumbnail_path": item.get("thumbnail_path"),
                    "url": item["storage_path"],
                    "thumbnail_url": item.get("thumbnail_path"),
                    "created_at": now,
                }
            )
        memory["updated_at"] = now
        return memory

    def delete_memory_media(self, user_id: str, memory_id: str, media_id: str) -> dict[str, Any]:
        memory = self._ensure_memory_access(user_id, memory_id)
        media_index = next(
            (i for i, item in enumerate(memory["media"]) if item["id"] == media_id),
            None,
        )
        if media_index is None:
            raise HTTPException(status_code=404, detail="Media not found.")
        memory["media"].pop(media_index)
        memory["updated_at"] = utcnow()
        return {"message": "Media deleted."}

    def memories_map(self, user_id: str) -> list[dict[str, Any]]:
        return [
            {
                "memory_id": memory["id"],
                "latitude": memory["latitude"],
                "longitude": memory["longitude"],
                "caption": memory["text"],
                "happened_at": memory["happened_at"],
            }
            for memory in self.list_memories(user_id, limit=500, offset=0)
            if memory["latitude"] is not None and memory["longitude"] is not None
        ]

    def create_upload_presign(self, user_id: str, file_name: str, folder: str) -> dict[str, Any]:
        couple_id = self.get_active_couple_id(user_id) or "solo"
        storage_path = f"{folder}/{couple_id}/{generate_id()}-{file_name}"
        return {
            "upload_url": f"https://example.supabase.local/storage/v1/object/sign/{storage_path}",
            "storage_path": storage_path,
            "expires_in_seconds": 900,
        }

    def get_today_question(self, user_id: str) -> dict[str, Any]:
        couple_id = self.get_active_couple_id(user_id)
        if not couple_id:
            raise HTTPException(status_code=404, detail="Active couple not found.")
        couple = self.couples[couple_id]
        today = date.today()
        instance_key = f"{couple_id}:{today.isoformat()}"
        if instance_key not in self.daily_instances:
            self.daily_instances[instance_key] = {
                "instance_id": generate_id(),
                "couple_id": couple_id,
                "prompt": DAILY_PROMPTS[today.toordinal() % len(DAILY_PROMPTS)],
                "prompt_date": today,
            }
        instance = self.daily_instances[instance_key]
        answers = self.daily_answers.get(instance["instance_id"], {})
        partner_ids = [mid for mid in couple["member_ids"] if mid != user_id]
        partner_id = partner_ids[0] if partner_ids else None
        return {
            **instance,
            "answered_by_me": user_id in answers,
            "answered_by_partner": bool(partner_id and partner_id in answers),
        }

    def answer_daily_question(self, user_id: str, instance_id: str, answer: str) -> None:
        instance = next(
            (item for item in self.daily_instances.values() if item["instance_id"] == instance_id),
            None,
        )
        if not instance:
            raise HTTPException(status_code=404, detail="Question instance not found.")
        if instance["couple_id"] != self.get_active_couple_id(user_id):
            raise HTTPException(status_code=403, detail="You cannot answer this question.")
        self.daily_answers.setdefault(instance_id, {})
        self.daily_answers[instance_id][user_id] = {"answer": answer, "created_at": utcnow()}

    def get_daily_results(self, user_id: str, instance_id: str) -> dict[str, Any]:
        instance = next(
            (item for item in self.daily_instances.values() if item["instance_id"] == instance_id),
            None,
        )
        if not instance:
            raise HTTPException(status_code=404, detail="Question instance not found.")
        couple_id = self.get_active_couple_id(user_id)
        if instance["couple_id"] != couple_id:
            raise HTTPException(status_code=403, detail="You cannot access these results.")
        couple = self.couples[couple_id]

        answers = self.daily_answers.get(instance_id, {})
        reveal = len(answers) >= 2
        partner_ids = [mid for mid in couple["member_ids"] if mid != user_id]
        partner_id = partner_ids[0] if partner_ids else None
        return {
            "instance_id": instance_id,
            "prompt": instance["prompt"],
            "reveal": reveal,
            "my_answer": answers.get(user_id, {}).get("answer"),
            "partner_answer": answers.get(partner_id, {}).get("answer") if reveal and partner_id else None,
        }

    def list_bucket_items(self, user_id: str) -> list[dict[str, Any]]:
        couple_id = self.get_active_couple_id(user_id)
        if not couple_id:
            return []
        items = [item for item in self.bucket_items.values() if item["couple_id"] == couple_id]
        items.sort(key=lambda item: item["created_at"], reverse=True)
        return items

    def create_bucket_item(self, user_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        couple_id = self.get_active_couple_id(user_id)
        if not couple_id:
            raise HTTPException(status_code=400, detail="Pair with someone before creating bucket items.")
        now = utcnow()
        item = {
            "id": generate_id(),
            "couple_id": couple_id,
            "type": payload["type"],
            "title": payload["title"],
            "description": payload.get("description"),
            "target_date": payload.get("target_date"),
            "latitude": payload.get("latitude"),
            "longitude": payload.get("longitude"),
            "status": "planned",
            "created_by": user_id,
            "proof_memory_id": None,
            "completed_at": None,
            "created_at": now,
            "updated_at": now,
        }
        self.bucket_items[item["id"]] = item
        return item

    def update_bucket_item(self, user_id: str, item_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        item = self.bucket_items.get(item_id)
        if not item:
            raise HTTPException(status_code=404, detail="Bucket item not found.")
        if item["couple_id"] != self.get_active_couple_id(user_id):
            raise HTTPException(status_code=403, detail="You cannot update this bucket item.")
        for key, value in payload.items():
            if value is not None:
                item[key] = value
        item["updated_at"] = utcnow()
        return item

    def complete_bucket_item(self, user_id: str, item_id: str, proof_memory_id: str) -> dict[str, Any]:
        item = self.update_bucket_item(user_id, item_id, {})
        memory = self._ensure_memory_access(user_id, proof_memory_id)
        has_photo = any(media["media_type"] == "photo" for media in memory["media"])
        if not has_photo:
            raise HTTPException(status_code=400, detail="Completing a bucket item requires a proof photo.")
        item["status"] = "completed"
        item["proof_memory_id"] = proof_memory_id
        item["completed_at"] = utcnow()
        item["updated_at"] = utcnow()
        return item

    def delete_bucket_item(self, user_id: str, item_id: str) -> None:
        item = self.bucket_items.get(item_id)
        if not item:
            raise HTTPException(status_code=404, detail="Bucket item not found.")
        if item["couple_id"] != self.get_active_couple_id(user_id):
            raise HTTPException(status_code=403, detail="You cannot delete this bucket item.")
        del self.bucket_items[item_id]

    def list_special_dates(self, user_id: str) -> list[dict[str, Any]]:
        couple_id = self.get_active_couple_id(user_id)
        if not couple_id:
            return []
        dates = [item for item in self.special_dates.values() if item["couple_id"] == couple_id]
        dates.sort(key=lambda item: item["event_date"])
        return dates

    def create_special_date(self, user_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        couple_id = self.get_active_couple_id(user_id)
        if not couple_id:
            raise HTTPException(status_code=400, detail="Pair with someone before adding special dates.")
        special_date = {
            "id": generate_id(),
            "couple_id": couple_id,
            "title": payload["title"],
            "event_date": payload["event_date"],
            "category": payload["category"],
            "created_at": utcnow(),
        }
        self.special_dates[special_date["id"]] = special_date
        return special_date

    def update_special_date(self, user_id: str, date_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        couple_id = self.get_active_couple_id(user_id)
        sd = self.special_dates.get(date_id)
        if not sd or sd["couple_id"] != couple_id:
            raise HTTPException(status_code=404, detail="Special date not found.")
        for key, value in payload.items():
            if value is not None:
                sd[key] = value
        return sd

    def delete_special_date(self, user_id: str, date_id: str) -> None:
        couple_id = self.get_active_couple_id(user_id)
        sd = self.special_dates.get(date_id)
        if not sd or sd["couple_id"] != couple_id:
            raise HTTPException(status_code=404, detail="Special date not found.")
        del self.special_dates[date_id]

    def create_future_capsule(self, user_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        couple_id = self.get_active_couple_id(user_id)
        if not couple_id:
            raise HTTPException(status_code=400, detail="Pair with someone before creating capsules.")
        capsule = {
            "id": generate_id(),
            "couple_id": couple_id,
            "created_by": user_id,
            "title": payload["title"],
            "encrypted_payload": payload["encrypted_payload"],
            "open_at": payload["open_at"],
            "media_path": payload.get("media_path"),
            "status": "locked",
            "created_at": utcnow(),
        }
        self.future_capsules[capsule["id"]] = capsule
        return self._capsule_view(capsule)

    def _capsule_view(self, capsule: dict[str, Any], include_payload: bool = False) -> dict[str, Any]:
        available = capsule["open_at"] <= utcnow()
        return {
            "id": capsule["id"],
            "title": capsule["title"],
            "open_at": capsule["open_at"],
            "status": "available" if available else capsule["status"],
            "media_path": capsule.get("media_path"),
            "unlocked_payload": capsule["encrypted_payload"] if include_payload and available else None,
            "created_at": capsule["created_at"],
        }

    def list_future_capsules(self, user_id: str) -> list[dict[str, Any]]:
        couple_id = self.get_active_couple_id(user_id)
        if not couple_id:
            return []
        capsules = [item for item in self.future_capsules.values() if item["couple_id"] == couple_id]
        capsules.sort(key=lambda item: item["open_at"])
        return [self._capsule_view(item) for item in capsules]

    def unlock_future_capsule(self, user_id: str, capsule_id: str) -> dict[str, Any]:
        capsule = self.future_capsules.get(capsule_id)
        if not capsule:
            raise HTTPException(status_code=404, detail="Capsule not found.")
        if capsule["couple_id"] != self.get_active_couple_id(user_id):
            raise HTTPException(status_code=403, detail="You cannot unlock this capsule.")
        if capsule["open_at"] > utcnow():
            raise HTTPException(status_code=400, detail="Capsule is still locked.")
        capsule["status"] = "opened"
        return self._capsule_view(capsule, include_payload=True)

    def create_nudge(self, user_id: str) -> dict[str, Any]:
        couple_id = self.get_active_couple_id(user_id)
        if not couple_id:
            raise HTTPException(status_code=404, detail="Active couple not found.")
        couple = self.couples[couple_id]
        partner_ids = [mid for mid in couple["member_ids"] if mid != user_id]
        if not partner_ids:
            raise HTTPException(status_code=400, detail="A partner is required to send a nudge.")
        sender_name = self.profiles.get(user_id, {}).get("full_name") or "Partnerin"
        notification = {
            "id": generate_id(),
            "type": "think_of_you",
            "title": "Seni düşünüyorum",
            "body": f"{sender_name} seni düşünüyor.",
            "created_at": utcnow(),
        }
        self.notifications.setdefault(couple_id, []).append(notification)
        return notification

    def get_user_push_tokens(self, user_id: str) -> list[str]:
        return [device["token"] for device in self.devices.get(user_id, [])]

    def build_dashboard(self, user_id: str) -> dict[str, Any]:
        couple_id = self.get_active_couple_id(user_id)
        if not couple_id:
            raise HTTPException(status_code=404, detail="Active couple not found.")
        couple = self.couples[couple_id]
        relationship_counter = None
        start_date = couple.get("relationship_start_date")
        if start_date:
            now = utcnow()
            delta = now - datetime.combine(start_date, datetime.min.time(), tzinfo=timezone.utc)
            relationship_counter = RelationshipCounter(
                years=delta.days // 365,
                days=delta.days,
                hours=int(delta.total_seconds() // 3600),
            )

        today = date.today()
        dates = [item for item in self.special_dates.values() if item["couple_id"] == couple_id]
        dates.sort(key=lambda item: item["event_date"])
        cards = [
            CountdownCard(
                title=item["title"],
                event_date=item["event_date"],
                days_until=(item["event_date"] - today).days,
                category=item["category"],
            )
            for item in dates
        ]
        cards.sort(key=lambda card: card.days_until)
        memories = [item for item in self.memories.values() if item["couple_id"] == couple_id]
        memories.sort(key=lambda item: item["happened_at"], reverse=True)
        last_memory = memories[0] if memories else None
        return {
            "couple_id": couple_id,
            "relationship_counter": relationship_counter,
            "next_countdowns": cards[:5],
            "last_memory_preview": last_memory["text"] if last_memory else None,
            "notifications": self.notifications.get(couple_id, [])[-5:],
        }


DEV_STORE = InMemoryStore(
    profiles={},
    devices={},
    invites={},
    couples={},
    memories={},
    daily_instances={},
    daily_answers={},
    bucket_items={},
    special_dates={},
    future_capsules={},
    notifications={},
)


SUPABASE_STORE = None


def get_store() -> StoreProtocol:
    global SUPABASE_STORE

    settings = get_settings()
    if settings.supabase_url and settings.supabase_service_role_key and settings.supabase_anon_key:
        if SUPABASE_STORE is None:
            from app.services.supabase_store import SupabaseStore

            SUPABASE_STORE = SupabaseStore(settings)
        return SUPABASE_STORE
    return DEV_STORE
