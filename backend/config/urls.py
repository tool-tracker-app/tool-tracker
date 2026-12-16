from backend_platform.api import create_api
from cleanforce_identity.api import router as identity_router
from django.urls import include, path

from accounts import sign_in
from accounts.api import router as accounts_router
from companies.api import router as company_router
from equipment.api import router as tools_router
from equipment.catalog_api import router as catalog_router
from equipment.intake_api import router as intake_router
from equipment.operations_api import router as operations_router
from evidence.api import router as evidence_router
from evidence.openapi import describe_streams
from work.api import router as work_router

from .api import router as session_router
from .health import readiness
from .read_api import router as read_router
from .training import router as training_router

api = create_api(title="Tool Tracker API", version="0.1.0")
api.add_router("", identity_router)
api.add_router("", accounts_router)
api.add_router("", sign_in.router)
api.add_router("", session_router)
api.add_router("", tools_router)
api.add_router("", catalog_router)
api.add_router("", operations_router)
api.add_router("", intake_router)
api.add_router("", company_router)
api.add_router("", work_router)
api.add_router("", evidence_router)
api.add_router("", read_router)
api.add_router("", training_router)
describe_streams(api)

urlpatterns = [
    path("healthz", readiness),
    # Google and Microsoft send the browser back here, so it is a page, not a JSON endpoint.
    path("api/auth/providers/<str:provider>/callback", sign_in.callback),
    path("", include("backend_platform.urls")),
    path("api/", api.urls),
]
