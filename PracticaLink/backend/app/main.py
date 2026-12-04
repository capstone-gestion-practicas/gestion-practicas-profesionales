import os

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text

from app.core.database import engine
from app.auth.routes import router as auth_router
from app.informes.routes import router as informes_router
from app.evaluaciones.routes import router as evaluaciones_router
from app.entregas_academicas.routes import router as entregas_academicas_router
from app.docentes.routes import router as docentes_router
from app.practicas.routes import router as practicas_router
from app.estudiantes.routes import router as estudiantes_router
from app.revisiones.routes import router as revisiones_router
from app.usuarios.routes import router as usuarios_router
from app.empresas.routes import router as empresas_router
from app.api.routes.incidencias import router as incidencias_legacy_router
from app.api.routes.notificaciones import router as notificaciones_router
from app.seguimientos.routes import router as seguimientos_router
from app.incidencias.routes import router as incidencias_ep06_router

app = FastAPI(
    title="PracticaLink API",
    version="0.1.0"
)

frontend_origins = [
    origin.strip().rstrip("/")
    for origin in os.getenv("FRONTEND_ORIGINS", "").split(",")
    if origin.strip()
]

# CORS para permitir conexión desde Angular/Ionic
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:4200",
        "http://127.0.0.1:4200",
        "http://localhost:8100",
        "http://127.0.0.1:8100",
        "http://localhost",
        "https://localhost",
        "capacitor://localhost",
        *frontend_origins,
    ],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth_router)
app.include_router(docentes_router)
app.include_router(informes_router)
app.include_router(evaluaciones_router)
app.include_router(entregas_academicas_router)
# EP06 antes que prácticas: GET /practicas/con-incidencias-pendientes (HU017)
# no debe ser capturado por GET /practicas/{id_practica}. Registro único.
app.include_router(incidencias_ep06_router)
app.include_router(incidencias_legacy_router)
app.include_router(practicas_router)
app.include_router(estudiantes_router)
app.include_router(revisiones_router)
app.include_router(usuarios_router)
app.include_router(empresas_router)
app.include_router(notificaciones_router)
app.include_router(seguimientos_router)


@app.get("/")
def root():
    return {
        "app": "PracticaLink API",
        "status": "ok"
    }


@app.get("/health/database")
def database_health():
    with engine.connect() as connection:
        result = connection.execute(
            text("""
                SELECT
                    current_database(),
                    current_user,
                    NOW()
            """)
        ).fetchone()

    return {
        "database": result[0],
        "user": result[1],
        "server_time": result[2]
    }
