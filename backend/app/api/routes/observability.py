from __future__ import annotations

import logging

from fastapi import APIRouter, Request, status

from app.api.rate_limit import limiter
from app.core.observability import log_extra, scrub_value
from app.schemas.observability import ClientErrorReport, ClientErrorReportResponse

logger = logging.getLogger(__name__)
router = APIRouter(tags=["observability"])


@router.post(
    "/client-errors",
    response_model=ClientErrorReportResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
@limiter.limit("60/minute")
async def report_client_error(
    request: Request, payload: ClientErrorReport
) -> ClientErrorReportResponse:
    logger.error(
        "Client error report",
        extra=log_extra(
            source=payload.source,
            client_message=payload.message,
            client_stack=payload.stack,
            client_context=scrub_value(payload.context),
        ),
    )
    return ClientErrorReportResponse(status="accepted")
