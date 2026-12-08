"""CampCart API — FastAPI application factory."""
from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.config import get_settings
from app.core import ratelimit
from app.core.deps import client_ip
from app.core.errors import ApiError, install_error_handlers
from app.routers import (
    admin_auth,
    admin_config,
    admin_core,
    admin_ops,
    auth,
    community,
    media,
    messages,
    offers,
    products,
    public,
    students,
    transactions,
)
from app.services import jobs
from app.services.audit import request_ip

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")

MAX_BODY_BYTES = 60 * 1024 * 1024  # largest allowed upload (video) + multipart overhead


@asynccontextmanager
async def lifespan(_: FastAPI):
    settings = get_settings()
    if settings.background_jobs_enabled and settings.app_env != "test":
        jobs.start()
    yield
    jobs.stop()


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title="CampCart API",
        version="1.0.0",
        description="University-exclusive student marketplace. Buy Smart. Sell Easy. Stay Connected.",
        lifespan=lifespan,
        docs_url="/docs" if not settings.is_production else None,
        redoc_url="/redoc" if not settings.is_production else None,
        openapi_url="/openapi.json" if not settings.is_production else None,
    )
    install_error_handlers(app)

    @app.middleware("http")
    async def guard(request: Request, call_next):
        ip = client_ip(request)
        token = request_ip.set(ip)
        try:
            length = request.headers.get("content-length")
            if length and length.isdigit() and int(length) > MAX_BODY_BYTES:
                return JSONResponse({"error": {"code": "payload_too_large", "message": "Request is too large"}},
                                    status_code=413)
            try:
                ratelimit.hit("global", ip or "unknown", 600, 60)
            except ApiError as exc:
                return JSONResponse({"error": {"code": exc.code, "message": exc.message}}, status_code=429,
                                    headers={"Retry-After": "30"})
            response = await call_next(request)
        finally:
            request_ip.reset(token)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "no-referrer")
        response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
        if not request.url.path.startswith(("/docs", "/redoc")):
            response.headers.setdefault("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
        if settings.is_production:
            response.headers.setdefault("Strict-Transport-Security", "max-age=63072000; includeSubDomains")
        if request.url.path.startswith(("/auth", "/admin", "/students/me")):
            response.headers.setdefault("Cache-Control", "no-store")
        return response

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=False,  # bearer tokens, no cookies
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
        allow_headers=["Authorization", "Content-Type"],
        max_age=600,
    )

    for r in (public, auth, students, products, offers, transactions, messages, community, media,
              admin_auth, admin_core, admin_ops, admin_config):
        app.include_router(r.router)
    return app


app = create_app()
