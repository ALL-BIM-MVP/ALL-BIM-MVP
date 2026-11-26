
-----------------------------------------------------------
---  USUARIOS / ROLES / PROYECTOS
------------------------------------------------------------

CREATE TABLE modules(
    module_id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    -- Clave estable para rutas/referencias ("metrados", no "METRADOS
    -- BIM") — mismo criterio code/label_default que builtin_field_catalog.
    code VARCHAR(40) UNIQUE NOT NULL,
    name VARCHAR(80) NOT NULL,
    is_active BOOLEAN NOT NULL
);

CREATE TABLE roles (
    role_id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name VARCHAR(40) UNIQUE NOT NULL,
    is_assignable BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE users (
    user_id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name VARCHAR(60) NOT NULL CHECK (LENGTH(TRIM(name)) > 0),
    -- Nullable a propósito: cuentas ya registradas antes de este campo
    -- no tienen con qué llenarlo, y el registro no lo exige todavía.
    last_name VARCHAR(80),
    email VARCHAR(256) UNIQUE NOT NULL,
    password_hash VARCHAR(256) NOT NULL,
    -- Solo se llena si el usuario subió una foto propia — NULL = sin
    -- foto, el frontend decide cómo mostrarlo (iniciales, ícono
    -- genérico, etc.), no se genera ninguna imagen de reemplazo acá
    -- (a diferencia de la portada de proyecto, que sí tiene un
    -- default real porque una tarjeta de proyecto necesita mostrar
    -- SIEMPRE alguna imagen).
    profile_picture_path TEXT,

    -- active: inhabilitar cuenta — REVERSIBLE, lo usa un administrador
    -- ante sospecha de abuso (ej. demasiadas subidas, actividad rara).
    -- No es lo mismo que is_deleted, ver abajo.
    active BOOLEAN DEFAULT TRUE,
    deactivated_by INT REFERENCES users(user_id),
    deactivated_at TIMESTAMPTZ,

    -- is_deleted: baja de cuenta — soft-delete real, NO reversible
    -- desde la API (aunque el dato técnicamente sigue en la fila). La
    -- razón de tener las dos banderas separadas es justamente esa:
    -- active sirve para suspender sin perder la posibilidad de
    -- reactivar, is_deleted es la baja definitiva. Puede activarla el
    -- propio usuario (autogestión) o un administrador. Deliberadamente
    -- NO se borra la fila ni se tocan sus datos relacionados (archivos
    -- subidos, membresías de proyecto, invitaciones enviadas/recibidas
    -- siguen intactos, con sus FK apuntando a este mismo user_id) — la
    -- única excepción es la foto de perfil, que si se borra de verdad
    -- (archivo físico + esta misma columna a NULL).
    is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
    deleted_by INT REFERENCES users(user_id),
    deleted_at TIMESTAMPTZ,

    created_at TIMESTAMPTZ DEFAULT NOW(),
    role_id INT NOT NULL REFERENCES roles(role_id),

    -- Segunda barrera (la primera es el chequeo explícito en
    -- users.service.ts, deleteUserCore): a nivel de BD, ninguna fila
    -- con role_id=1 (ADMINISTRADOR, ver system-data.sql) puede quedar
    -- con is_deleted=true, sin importar por qué camino se intente
    -- (autogestión, otro administrador, un script suelto). Es la única
    -- cuenta que puede asignar el resto de los roles
    -- (is_assignable=false) — perderla deja la plataforma sin forma de
    -- administrarse.
    CONSTRAINT chk_users_administrador_no_deletable
        CHECK (NOT (is_deleted AND role_id = 1))
);

CREATE TABLE user_invitations (
    invitation_id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    email VARCHAR(256) NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL DEFAULT NOW() + INTERVAL '1 days',
    used BOOLEAN NOT NULL DEFAULT FALSE,
    role_id INT NOT NULL REFERENCES roles(role_id)
);

-- Un solo código vigente por usuario y tipo de operación. El hash evita
-- guardar el código legible; los contadores limitan intentos y reenvíos.
CREATE TABLE password_verification_codes (
    user_id INT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    purpose VARCHAR(24) NOT NULL CHECK (purpose IN ('password_reset', 'password_change')),
    code_hash VARCHAR(60) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL,
    attempt_count SMALLINT NOT NULL DEFAULT 0 CHECK (attempt_count BETWEEN 0 AND 3),
    request_count SMALLINT NOT NULL DEFAULT 1 CHECK (request_count BETWEEN 1 AND 5),
    request_window_started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    consumed_at TIMESTAMPTZ,
    PRIMARY KEY (user_id, purpose),
    CONSTRAINT password_verification_codes_expiry_check CHECK (expires_at > created_at)
);
CREATE INDEX idx_password_verification_codes_expires_at
    ON password_verification_codes(expires_at);

CREATE TABLE refresh_tokens (
    refresh_token_id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    user_id INT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE
);

CREATE TABLE projects (
    project_id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name VARCHAR(100) NOT NULL CHECK (LENGTH(TRIM(name)) > 0),
    description TEXT,
    location VARCHAR(120),
    client VARCHAR(150),
    contractor VARCHAR(150),
    start_date DATE,
    end_date DATE,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    owner_id INT NOT NULL REFERENCES users(user_id),
    created_by INT NOT NULL REFERENCES users(user_id),
    -- Portada del proyecto: NO es un archivo de `files` (no es un
    -- "documento del proyecto" de ningún módulo, y se sirve pública
    -- desde uploads/public/covers/) — mismo criterio que
    -- users.profile_picture_path. Todas NULL = el proyecto no tiene
    -- portada propia y el backend sirve la imagen por defecto
    -- (uploads/public/default/). Así TODO lo que queda en `files`
    -- pertenece a algún módulo (files.module_id NOT NULL). Se quitó la
    -- tabla project_images (su tipo 'gallery' nunca lo usó ningún código).
    cover_image_path TEXT,
    cover_image_name VARCHAR(150),
    cover_image_mime_type VARCHAR(255),
    CONSTRAINT chk_projects_cover_image
        CHECK ((cover_image_path IS NULL) = (cover_image_name IS NULL))
);
-- Postgres no indexa automático las columnas de FK (solo el lado
-- referenciado) — GET /projects (scope mine/member) filtra por esto
-- en cada login/carga del dashboard, importa más a medida que crece la
-- cantidad de USUARIOS, no de proyectos (ver
-- docs/roadmap/mejoras-backend-post-auditoria.md, punto 2).
CREATE INDEX idx_projects_owner_id ON projects(owner_id);

-- ------------------------------------------------------------
-- MÓDULOS + ROLES/PERMISOS POR MÓDULO (Fase 2, ver
-- docs/roadmap-modulos-y-permisos.md) — reemplaza project_roles
-- (rol de proyecto con nombre libre, sin tabla de permisos detrás).
-- Dos niveles, no uno: administración del proyecto (owner implícito +
-- project_members.is_admin, ambos con acceso total, SIN pasar por
-- estas tablas — ver comentario en project_members más abajo) y
-- trabajo dentro de un módulo puntual (esto de acá, granular, solo
-- aplica a quien no es owner ni admin).
-- ------------------------------------------------------------

CREATE TABLE module_permissions (
    module_permission_id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    -- Vocabulario ÚNICO, reusado entre TODOS los módulos (no un
    -- catálogo distinto por módulo) — view/upload/process/delete son
    -- reales hoy (Metrados), export/configure quedan reservados para
    -- las Fases 4/5 pero ya con su código sembrado, para no tener que
    -- migrar de nuevo cuando lleguen.
    code VARCHAR(40) UNIQUE NOT NULL,
    label_default VARCHAR(60) NOT NULL
);

CREATE TABLE module_roles (
    module_role_id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    module_id INT NOT NULL REFERENCES modules(module_id) ON DELETE CASCADE,
    name VARCHAR(60) NOT NULL,
    -- Frase corta para el tooltip "¿qué significa este rol?" del
    -- frontend — dato de catálogo, no texto fijo del lado cliente
    -- (así nunca queda desactualizada si cambian los permisos reales).
    description TEXT,
    UNIQUE(module_id, name)
);

CREATE TABLE module_role_permissions (
    module_role_id INT NOT NULL REFERENCES module_roles(module_role_id) ON DELETE CASCADE,
    module_permission_id INT NOT NULL REFERENCES module_permissions(module_permission_id) ON DELETE CASCADE,
    PRIMARY KEY (module_role_id, module_permission_id)
);

CREATE TABLE project_members(
    project_member_id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    project_id INT NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE,
    user_id INT NOT NULL REFERENCES users(user_id),
    -- is_admin = acceso TOTAL a todos los módulos del proyecto, sin
    -- necesidad de fila en project_member_module_roles — es un bypass
    -- de código (ver services/project-access.service.ts), no una
    -- asignación implícita del rol "Administrador" en cada módulo:
    -- así un permiso nuevo que se agregue el día de mañana lo tiene
    -- automático, sin tener que acordarse de sembrarlo para este rol
    -- en cada módulo. El owner (projects.owner_id) tiene el mismo
    -- acceso total sin necesitar siquiera una fila acá.
    is_admin BOOLEAN NOT NULL DEFAULT FALSE,
    joined_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(project_id,user_id)
);
-- "¿a qué proyectos pertenece este usuario?" — usado en el scope
-- mine/member de GET /projects, misma justificación que
-- idx_projects_owner_id de arriba (ver
-- docs/roadmap/mejoras-backend-post-auditoria.md, punto 2).
CREATE INDEX idx_project_members_user_id ON project_members(user_id);

-- Rol de módulo de un miembro que NO es owner ni admin — si un
-- miembro no tiene fila acá para un módulo dado, el mínimo por
-- defecto es "puede ver, sin cambiar nada" en TODOS los módulos (ver
-- resolveModuleAccess) — nunca "sin acceso a nada", esa restricción
-- más dura queda para el futuro (ver roadmap, Fase 2).
CREATE TABLE project_member_module_roles (
    project_member_module_role_id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    project_member_id INT NOT NULL REFERENCES project_members(project_member_id) ON DELETE CASCADE,
    module_id INT NOT NULL REFERENCES modules(module_id) ON DELETE CASCADE,
    module_role_id INT NOT NULL REFERENCES module_roles(module_role_id),
    UNIQUE(project_member_id, module_id)
);

CREATE TABLE project_invitations(
    invitation_id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    email VARCHAR(256) NOT NULL,
    status VARCHAR(20) DEFAULT 'pendiente' NOT NULL CHECK(status IN ('pendiente', 'aceptado', 'rechazado', 'cancelado')),
    responded_at TIMESTAMPTZ DEFAULT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL DEFAULT NOW() + INTERVAL '3 days',
    project_id INT NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE,
    -- Mismo criterio que project_members.is_admin — si es admin, no
    -- hace falta ninguna fila en project_invitation_module_roles.
    is_admin BOOLEAN NOT NULL DEFAULT FALSE,
    invited_by INT NOT NULL REFERENCES users(user_id)
);
-- getListInvitationsOfProjectService filtra por esto en cada listado
-- de invitaciones de un proyecto (ver
-- docs/roadmap/mejoras-backend-post-auditoria.md, punto 2).
CREATE INDEX idx_project_invitations_project_id ON project_invitations(project_id);

-- Espejo de project_member_module_roles, pero sobre la invitación
-- (todavía no existe el project_member) — se copia 1:1 a
-- project_member_module_roles recién cuando se acepta (ver
-- updateStatusInvitationService).
CREATE TABLE project_invitation_module_roles (
    invitation_id INT NOT NULL REFERENCES project_invitations(invitation_id) ON DELETE CASCADE,
    module_id INT NOT NULL REFERENCES modules(module_id) ON DELETE CASCADE,
    module_role_id INT NOT NULL REFERENCES module_roles(module_role_id),
    PRIMARY KEY (invitation_id, module_id)
);


------------------------
 --- ARCHIVOS 
------------------------

CREATE TABLE files (
    file_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    project_id INT NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE,
    -- Módulo dueño del archivo (Metrados, Almacén, futuros): un archivo
    -- es de UN proyecto Y de UN módulo. Subir/borrar exige el permiso de
    -- ese módulo (assertModulePermission), no solo ser miembro del
    -- proyecto. Los archivos que genera el propio backend (Excel
    -- exportado, .frag) lo fijan en el servidor; en una subida manual lo
    -- manda el cliente (module_code) y el backend NUNCA asume uno. Sin
    -- ON DELETE explícito a propósito: las filas de `modules` no se
    -- borran nunca. La portada del proyecto ya no vive acá (ver
    -- projects.cover_image_path).
    module_id INT NOT NULL REFERENCES modules(module_id),
    -- 'fragments': migración del visor a ThatOpen (ver
    -- docs/roadmap/migracion-visor-thatopen-backend.md, B1/B2) — un
    -- .frag generado a partir de un 'ifc' ya procesado, mismo patrón
    -- que 'excel' (generated_from_ifc_file_id más abajo).
    file_type VARCHAR(20) NOT NULL CHECK (file_type IN ('ifc','excel','pdf','txt','image','other','fragments')),
    name VARCHAR(150) NOT NULL,
    file_path TEXT NOT NULL,
    file_size BIGINT,
    checksum TEXT,
    mime_type VARCHAR(255),
    -- Solo se llena para file_type='image' cuando se pudo generar la
    -- miniatura al subir (ver utils/thumbnail.ts, backend). NULL =
    -- no disponible (no es imagen, o sharp no pudo procesarla) — nunca
    -- se expone tal cual al cliente, GET /files/:id/thumbnail y el
    -- has_thumbnail de la API son lo único público derivado de esto.
    thumbnail_path TEXT,
    uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    uploaded_by INT NOT NULL REFERENCES users(user_id)
);
-- getProjectFilesService (listado de archivos de un proyecto) y la
-- consulta de "estado de elementos" filtran por esto siempre — ver
-- docs/roadmap/mejoras-backend-post-auditoria.md, punto 2.
CREATE INDEX idx_files_project_id ON files(project_id);

-- Metadatos de PLANOS BIM asociados al archivo privado existente.
-- Coordenadas del recuadro normalizadas al área visible del PDF (0..1).
CREATE TABLE planos_folders (
    project_id INT NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE,
    name VARCHAR(100) NOT NULL,
    slug VARCHAR(120) NOT NULL,
    source VARCHAR(20) NOT NULL DEFAULT 'all_bim' CHECK (source IN ('all_bim', 'acc_autodesk')),
    parent_slug VARCHAR(120),
    is_default BOOLEAN NOT NULL DEFAULT FALSE,
    sort_order INT NOT NULL DEFAULT 100,
    PRIMARY KEY (project_id, slug),
    CONSTRAINT planos_folders_name_not_blank CHECK (length(btrim(name)) > 0),
    CONSTRAINT planos_folders_slug_not_blank CHECK (length(btrim(slug)) > 0),
    CONSTRAINT planos_folders_parent_not_self CHECK (parent_slug IS NULL OR parent_slug <> slug)
);
CREATE UNIQUE INDEX idx_planos_folders_project_name
    ON planos_folders(project_id, source, COALESCE(parent_slug, ''), lower(name));

CREATE TABLE planos_documents (
    file_id BIGINT PRIMARY KEY REFERENCES files(file_id) ON DELETE CASCADE,
    project_id INT NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE,
    folder VARCHAR(120) NOT NULL,
    zone VARCHAR(8),
    level VARCHAR(8),
    drawing_number VARCHAR(20),
    highlight JSONB CHECK (
        highlight IS NULL OR (
            jsonb_typeof(highlight) = 'object'
            AND jsonb_typeof(highlight->'x') = 'number'
            AND jsonb_typeof(highlight->'y') = 'number'
            AND jsonb_typeof(highlight->'width') = 'number'
            AND jsonb_typeof(highlight->'height') = 'number'
            AND (highlight->>'x')::NUMERIC >= 0
            AND (highlight->>'y')::NUMERIC >= 0
            AND (highlight->>'width')::NUMERIC > 0
            AND (highlight->>'height')::NUMERIC > 0
            AND (highlight->>'x')::NUMERIC + (highlight->>'width')::NUMERIC <= 1
            AND (highlight->>'y')::NUMERIC + (highlight->>'height')::NUMERIC <= 1
        )
    )
);
CREATE INDEX idx_planos_documents_project_filter
    ON planos_documents(project_id, zone, level, folder);

-- ------------------------------------------------------------
-- ESPECIALIDADES Y VERSIONADO DE IFC (Fase 3, ver
-- docs/roadmap-modulos-y-permisos.md)
-- ------------------------------------------------------------

-- Catálogo en BD, mismo patrón que "modules" (code estable para
-- referencias/Zod, name para mostrar). is_active permite desactivar
-- una especialidad sin borrar el historial de documentos que ya la
-- usan (specialty_id no se toca al desactivar).
CREATE TABLE ifc_specialties (
    ifc_specialty_id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    code VARCHAR(40) UNIQUE NOT NULL,
    name VARCHAR(80) NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE
);

-- Identidad ESTABLE de "un IFC" a través de sus versiones (ej. "Modelo
-- de Estructuras" — v1, v2, v3...). Las subidas concretas (cada .ifc
-- físico, con su propia fila en files/ifc_files) cuelgan de acá vía
-- ifc_files.ifc_document_id, ver abajo. specialty_id es nullable
-- porque los documentos del backfill (IFCs subidos antes de esta
-- fase) no tienen especialidad asignada — los documentos nuevos SÍ la
-- piden por Zod al crearse (backend, no acá).
CREATE TABLE ifc_documents (
    ifc_document_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    project_id INT NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE,
    name VARCHAR(150) NOT NULL,
    specialty_id INT REFERENCES ifc_specialties(ifc_specialty_id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by INT NOT NULL REFERENCES users(user_id)
);
-- El árbol de documentos IFC de un proyecto (GET /projects/:id/ifc-documents)
-- filtra por esto — ver docs/roadmap/mejoras-backend-post-auditoria.md,
-- punto 2.
CREATE INDEX idx_ifc_documents_project_id ON ifc_documents(project_id);

CREATE TABLE ifc_files (
    ifc_file_id BIGINT PRIMARY KEY REFERENCES files(file_id) ON DELETE CASCADE,
    ifc_document_id BIGINT NOT NULL REFERENCES ifc_documents(ifc_document_id) ON DELETE CASCADE,
    -- version_number SIEMPRE lo calcula el backend (MAX actual + 1
    -- dentro de una transacción con lock, ver ifc-documents.service.ts)
    -- nunca lo manda el cliente — así no hace falta (ni tiene sentido)
    -- una restricción de "no saltar números": el backend físicamente
    -- no puede generar un hueco.
    version_number INT NOT NULL,
    -- Solo una versión "vigente" por documento a la vez — la única que
    -- tiene datos derivados cargados (ifc_elements/ifc_properties/
    -- metrado_partidas/...). Cuando una versión nueva pasa a vigente,
    -- la vieja queda como "tombstone": su fila ifc_files (y la de
    -- files) persiste como registro histórico (quién subió, cuándo, el
    -- .ifc físico sigue descargable) pero sus datos derivados se
    -- borran — ver insertarResultado en ifc-processing-runner.ts. Por
    -- eso ifc_elements/metrado_partidas de una versión is_current=false
    -- nunca deberían existir en la práctica (invariante de aplicación,
    -- reforzada por ese mismo flujo, no hay forma limpia de expresarlo
    -- como CHECK entre tablas en Postgres).
    is_current BOOLEAN NOT NULL DEFAULT TRUE,
    schema_version VARCHAR(10),
    -- properties_ready indica que el catálogo del archivo está guardado,
    -- pero todavía no se calcularon partidas ni metrados.
    status VARCHAR(20) NOT NULL DEFAULT 'processing'
        CHECK (status IN ('processing','properties_ready','done','error')),
    processed_at TIMESTAMPTZ,
    error_message TEXT,

    -- Fase 4 (clasificación manual, ver docs/roadmap-modulos-y-permisos.md):
    -- snapshot de CON QUÉ config se clasificó esta versión puntual —
    -- copia de la fila de ifc_classification_configs/_fields vigente en
    -- el momento de procesar, no una referencia viva. Si el admin
    -- cambia la config del proyecto después, esta versión ya procesada
    -- sigue mostrando fielmente con qué se hizo (mismo espíritu que el
    -- tombstone de versiones: nunca reinterpretar en silencio algo ya
    -- procesado). NULL para todo lo procesado en modo 'norma' (no hay
    -- nada que snapshotear, el comportamiento no varía por proyecto).
    classification_config_used JSONB,

    UNIQUE (ifc_document_id, version_number)
);
-- Como mucho una versión vigente por documento — ídem
-- idx_un_project_cover/idx_un_template_default más abajo.
CREATE UNIQUE INDEX idx_un_ifc_document_current ON ifc_files (ifc_document_id) WHERE is_current = true;

-- Excel generado a partir de un IFC procesado (Fase 5, ver
-- docs/roadmap-modulos-y-permisos.md) — ALTER acá (no en el CREATE
-- TABLE de "files" más arriba) porque "ifc_files" recién se define en
-- este punto del archivo, no antes. NULL para todo archivo que no sea
-- un Excel generado (subidas normales, incluidos Excel sueltos sin
-- relación a ningún IFC). ON DELETE CASCADE: si la versión de origen
-- se borra DE VERDAD (no un reemplazo de versión tipo tombstone, que
-- nunca borra la fila — ver Fase 3), los Excel generados desde ella se
-- borran con ella. Apunta a la VERSIÓN puntual (no al documento) — un
-- Excel siempre refleja el metrado de un momento específico; con un
-- JOIN a ifc_files se resuelve también a qué documento pertenece esa
-- versión, sin duplicar la columna.
ALTER TABLE files ADD COLUMN generated_from_ifc_file_id BIGINT REFERENCES ifc_files(ifc_file_id) ON DELETE CASCADE;


-- ------------------------------------------------------------
-- CLASIFICACIÓN ALTERNATIVA POR PROPIEDADES (Fase 4, ver
-- docs/roadmap-modulos-y-permisos.md)
-- ------------------------------------------------------------

-- Config activa de clasificación por proyecto — una sola fila por
-- proyecto (no hay "varias configs guardadas", a diferencia de
-- metrado_templates). mode='norma' (default) es el comportamiento de
-- siempre (clasifica contra norma_completa.json); mode='manual' lee
-- directo de propiedades que el usuario escribió a mano en cada
-- elemento IFC, identificadas por property_prefix (ver
-- ifc_classification_config_fields) — NUNCA por Pset_WallCommon ni
-- ningún otro Pset "técnico" que exporte Revit solo.
CREATE TABLE ifc_classification_configs (
    project_id INT PRIMARY KEY REFERENCES projects(project_id) ON DELETE CASCADE,
    -- Cómo se AGRUPAN los elementos en partidas — 'norma' (default,
    -- contra norma_completa.json) o 'manual' (propiedades exactas, ver
    -- ifc_classification_config_fields). Independiente de
    -- property_prefix de abajo — un proyecto puede clasificar contra
    -- la norma Y filtrar sus propiedades capturadas por prefijo al
    -- mismo tiempo, son dos preguntas distintas.
    mode VARCHAR(20) NOT NULL DEFAULT 'norma' CHECK (mode IN ('norma','manual')),
    mode_locked BOOLEAN NOT NULL DEFAULT FALSE,
    -- Prefijo de nombre de propiedad (ej. "CSRT-") que distingue lo que
    -- el usuario escribió a mano de lo que Revit exporta solo — filtra
    -- la captura general de propiedades de ese archivo
    -- (ifc_properties/columnas de plantilla) Y decide la prioridad de
    -- metrado (texto-prefijado > geométrico > tipado si hay prefijo;
    -- tipado > geométrico > texto si no) — en CUALQUIER mode, no solo
    -- 'manual'. NULL/"" = sin filtro, comportamiento de siempre.
    property_prefix VARCHAR(60),
    property_prefix_locked BOOLEAN NOT NULL DEFAULT FALSE,
    -- mode_locked/property_prefix_locked son locks INDEPENDIENTES a
    -- propósito (no un solo "locked" grupal) — se puede bloquear cómo
    -- se clasifica sin bloquear el prefijo, o viceversa. Un "bloquear
    -- todo" en la UI es responsabilidad del frontend (mandar los dos
    -- PUT), no un concepto del backend. Solo owner/admin los tocan
    -- (permiso 'configure' del módulo metrados).
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_by INT REFERENCES users(user_id)
);

-- Los 3 campos (código/descripción/unidad) que arma cada "partida" en
-- modo manual — normalizado en tabla aparte (no 3 pares de columnas
-- fijas en ifc_classification_configs) a propósito: el día que haga
-- falta soportar que un mismo elemento pertenezca a varias partidas
-- simultáneas (confirmado con datos reales: ~21% de los elementos de
-- un IFC de prueba real tenían 2+ códigos a la vez, ver roadmap) es
-- agregar filas con otro `slot`, no migrar el schema. v1 usa
-- ÚNICAMENTE slot=1 — el resto queda modular, no implementado todavía.
CREATE TABLE ifc_classification_config_fields (
    ifc_classification_config_field_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    project_id INT NOT NULL REFERENCES ifc_classification_configs(project_id) ON DELETE CASCADE,
    slot INT NOT NULL DEFAULT 1,
    -- Nombre EXACTO de la propiedad tal cual el usuario la ve en su
    -- IFC (ej. property_name="CSRT-Partida1") — nunca se reconstruye
    -- concatenando property_prefix + un patrón fijo, cada cliente
    -- puede nombrar sus propiedades distinto.
    -- property_set es OPCIONAL (nullable) a propósito: si no se manda,
    -- el pipeline busca la propiedad en CUALQUIER Pset del elemento
    -- (ver extraction.extraer_valor_propiedad) — solo code_property_name
    -- es obligatorio, sin nombre no hay con qué buscar nada.
    code_property_set VARCHAR(255),
    code_property_name VARCHAR(255) NOT NULL,
    -- Opcionales — si faltan, el pipeline cae al mismo fallback que ya
    -- existe (nombre del elemento IFC / inferir_unidad(dims)).
    description_property_set VARCHAR(255),
    description_property_name VARCHAR(255),
    unit_property_set VARCHAR(255),
    unit_property_name VARCHAR(255),

    UNIQUE (project_id, slot)
);

-- "Elemento conjunto" (estado de cantidad de elementos, ver
-- metrados-estado.*) — QUÉ campos componen la clave que decide si dos
-- elementos son "el mismo" (duplicado) o no. Antes era fijo (archivo +
-- guid + tag + código de partida, hardcodeado en el service); ahora es
-- configurable por proyecto, a propósito: el criterio fijo de 4 campos
-- no alcanza para todos los casos reales (ej. el cliente puede querer
-- comparar por una propiedad propia suya, tipo "Marca", en vez de o
-- además de esos 4). Se crea con default (los 4 campos builtin de
-- siempre) al mismo tiempo que ifc_classification_configs, en
-- POST /projects — así ningún proyecto queda sin config y el
-- comportamiento de antes de esto sigue siendo el default.
CREATE TABLE elemento_conjunto_configs (
    project_id INT PRIMARY KEY REFERENCES projects(project_id) ON DELETE CASCADE,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_by INT REFERENCES users(user_id)
);

-- Cada fila es UN campo de la clave, en orden (`position`). Mínimo 2
-- campos por proyecto (con 1 solo sería "filtrar por una propiedad",
-- no un criterio compuesto de "elemento conjunto" — validado en el
-- schema Zod, no acá). 'builtin' referencia uno de los 4 campos fijos
-- de siempre; 'property' referencia una propiedad capturada del IFC
-- (property_set OPCIONAL — igual que en clasificación manual, NULL
-- busca en cualquier Pset del elemento).
CREATE TABLE elemento_conjunto_config_fields (
    elemento_conjunto_config_field_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    project_id INT NOT NULL REFERENCES elemento_conjunto_configs(project_id) ON DELETE CASCADE,
    position INT NOT NULL,
    field_type VARCHAR(20) NOT NULL CHECK (field_type IN ('builtin', 'property')),
    builtin_field VARCHAR(30) CHECK (builtin_field IN ('file_name', 'global_id', 'tag', 'partida_code')),
    property_set VARCHAR(255),
    property_name VARCHAR(255),
    CHECK (
        (field_type = 'builtin' AND builtin_field IS NOT NULL AND property_name IS NULL)
        OR
        (field_type = 'property' AND builtin_field IS NULL AND property_name IS NOT NULL)
    ),
    UNIQUE (project_id, position)
);

-- ------------------------------------------------------------
-- ELEMENTOS Y PARTIDAS
-- ------------------------------------------------------------

CREATE TABLE ifc_elements (
    element_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    ifc_file_id BIGINT NOT NULL REFERENCES ifc_files(ifc_file_id) ON DELETE CASCADE,
    express_id BIGINT NOT NULL,
    global_id VARCHAR(64),
    tag VARCHAR(255),                 -- agrupador adicional (ver queries.sql)
    ifc_type VARCHAR(100),
    name VARCHAR(255),
    level_name VARCHAR(120),
    space_name VARCHAR(120),

    UNIQUE (ifc_file_id, express_id)
);
CREATE INDEX idx_ifc_elements_grouping
    ON ifc_elements (ifc_file_id, level_name, space_name, tag);

-- Fechas reales de ejecución, una fila por elemento y grupo de partida.
-- El documento IFC mantiene su identidad estable entre versiones.
CREATE TABLE production_element_executions (
    ifc_document_id BIGINT NOT NULL REFERENCES ifc_documents(ifc_document_id) ON DELETE CASCADE,
    source_ifc_file_id BIGINT REFERENCES ifc_files(ifc_file_id) ON DELETE SET NULL,
    element_id BIGINT NOT NULL,
    global_id VARCHAR(64) NOT NULL,
    group_index SMALLINT NOT NULL CHECK (group_index BETWEEN 1 AND 7),
    parameter_prefix VARCHAR(80) NOT NULL CHECK (BTRIM(parameter_prefix) <> ''),
    parametros JSONB NOT NULL,
    source VARCHAR(10) NOT NULL CHECK (source IN ('web', 'ifc')),
    updated_by INT REFERENCES users(user_id) ON DELETE SET NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    PRIMARY KEY (ifc_document_id, global_id, group_index),
    CHECK (jsonb_typeof(parametros) = 'object'),
    CHECK (
        parametros ? (parameter_prefix || '-FechaInicio' || group_index::TEXT)
        AND parametros ? (parameter_prefix || '-FechaFin' || group_index::TEXT)
    ),
    CHECK (
        parametros->(parameter_prefix || '-FechaInicio' || group_index::TEXT) IS NULL
        OR jsonb_typeof(parametros->(parameter_prefix || '-FechaInicio' || group_index::TEXT)) = 'null'
        OR (
            jsonb_typeof(parametros->(parameter_prefix || '-FechaInicio' || group_index::TEXT)) = 'string'
            AND parametros->>(parameter_prefix || '-FechaInicio' || group_index::TEXT) ~ '^[0-9]{8}$'
        )
    ),
    CHECK (
        parametros->(parameter_prefix || '-FechaFin' || group_index::TEXT) IS NULL
        OR jsonb_typeof(parametros->(parameter_prefix || '-FechaFin' || group_index::TEXT)) = 'null'
        OR (
            jsonb_typeof(parametros->(parameter_prefix || '-FechaFin' || group_index::TEXT)) = 'string'
            AND parametros->>(parameter_prefix || '-FechaFin' || group_index::TEXT) ~ '^[0-9]{8}$'
        )
    ),
    CHECK (
        parametros->>(parameter_prefix || '-FechaInicio' || group_index::TEXT) IS NULL
        OR parametros->>(parameter_prefix || '-FechaFin' || group_index::TEXT) IS NULL
        OR parametros->>(parameter_prefix || '-FechaInicio' || group_index::TEXT)
            <= parametros->>(parameter_prefix || '-FechaFin' || group_index::TEXT)
    )
);
CREATE INDEX idx_production_element_executions_element_id
    ON production_element_executions (ifc_document_id, element_id);

CREATE TABLE production_execution_history (
    history_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    ifc_document_id BIGINT NOT NULL REFERENCES ifc_documents(ifc_document_id) ON DELETE CASCADE,
    source_ifc_file_id BIGINT REFERENCES ifc_files(ifc_file_id) ON DELETE SET NULL,
    element_id BIGINT NOT NULL,
    global_id VARCHAR(64) NOT NULL,
    group_index SMALLINT NOT NULL CHECK (group_index BETWEEN 1 AND 7),
    parameter_prefix VARCHAR(80) NOT NULL,
    old_parametros JSONB NOT NULL,
    new_parametros JSONB NOT NULL,
    source VARCHAR(10) NOT NULL CHECK (source IN ('web', 'ifc')),
    changed_by INT REFERENCES users(user_id) ON DELETE SET NULL,
    changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_production_execution_history_element
    ON production_execution_history (ifc_document_id, global_id, group_index, changed_at DESC);

CREATE TABLE costs_contract_budgets (
    budget_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    project_id INT NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE,
    contract_code VARCHAR(120) NOT NULL CHECK (BTRIM(contract_code) <> ''),
    version_number INT NOT NULL CHECK (version_number > 0),
    rows JSONB NOT NULL CHECK (jsonb_typeof(rows) = 'array'),
    created_by INT NOT NULL REFERENCES users(user_id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (project_id, contract_code, version_number)
);
CREATE INDEX idx_costs_contract_budgets_project
    ON costs_contract_budgets (project_id, contract_code, version_number DESC);

CREATE TABLE costs_consolidations (
    consolidation_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    project_id INT NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE,
    contract_code VARCHAR(120) NOT NULL CHECK (BTRIM(contract_code) <> ''),
    cutoff_date DATE NOT NULL,
    budget_id BIGINT NOT NULL REFERENCES costs_contract_budgets(budget_id) ON DELETE RESTRICT,
    status VARCHAR(10) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
    payload JSONB NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
    created_by INT NOT NULL REFERENCES users(user_id),
    updated_by INT NOT NULL REFERENCES users(user_id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    closed_by INT REFERENCES users(user_id),
    closed_at TIMESTAMPTZ,
    UNIQUE (project_id, contract_code, cutoff_date),
    CHECK ((status = 'closed') = (closed_at IS NOT NULL AND closed_by IS NOT NULL))
);
CREATE INDEX idx_costs_consolidations_project_period
    ON costs_consolidations (project_id, contract_code, cutoff_date DESC);

CREATE TABLE costs_consolidation_events (
    event_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    consolidation_id BIGINT NOT NULL REFERENCES costs_consolidations(consolidation_id) ON DELETE CASCADE,
    action VARCHAR(12) NOT NULL CHECK (action IN ('created', 'updated', 'closed', 'reopened')),
    reason TEXT,
    changed_by INT NOT NULL REFERENCES users(user_id),
    changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_costs_consolidation_events_history
    ON costs_consolidation_events (consolidation_id, changed_at DESC);

CREATE TABLE costs_metrado_rules (
    rule_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    project_id INT NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE,
    partida VARCHAR(120) NOT NULL CHECK (BTRIM(partida) <> ''),
    property_set VARCHAR(255) NOT NULL CHECK (BTRIM(property_set) <> ''),
    property_name VARCHAR(255) NOT NULL CHECK (BTRIM(property_name) <> ''),
    created_by INT NOT NULL REFERENCES users(user_id),
    updated_by INT NOT NULL REFERENCES users(user_id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (project_id, partida)
);
CREATE INDEX idx_costs_metrado_rules_project
    ON costs_metrado_rules (project_id, partida);

CREATE TABLE metrado_partidas (
    partida_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    ifc_file_id BIGINT NOT NULL REFERENCES ifc_files(ifc_file_id) ON DELETE CASCADE,
    parent_id BIGINT REFERENCES metrado_partidas(partida_id) ON DELETE CASCADE,
    code VARCHAR(50) NOT NULL,
    description TEXT NOT NULL,
    unit VARCHAR(20),
    sort_order INT NOT NULL DEFAULT 0,

    UNIQUE (ifc_file_id, code)
);
CREATE INDEX idx_metrado_partidas_parent ON metrado_partidas (parent_id);

CREATE TABLE metrado_elements (
    metrado_element_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    partida_id BIGINT NOT NULL REFERENCES metrado_partidas(partida_id) ON DELETE CASCADE,
    element_id BIGINT NOT NULL REFERENCES ifc_elements(element_id) ON DELETE CASCADE,

    -- Dimensiones brutas de la caja envolvente (Largo/Ancho/Alto),
    -- directo de la geometría, sin prioridad revit. Informativas, NO
    -- son el metrado — un elemento curvo (tubería, conducto, acero
    -- doblado) puede tener un run_length mayor que su length en línea
    -- recta.
    length NUMERIC(18,6),
    width NUMERIC(18,6),
    height NUMERIC(18,6),

    -- run_length = "Longitud", el metrado lineal real (prioridad revit
    -- > geométrico como fallback — ver processing/ifc/metrados.py). Es
    -- el valor que se usa cuando la partida es de unidad 'm', distinto
    -- de "length" de arriba.
    run_length NUMERIC(18,6),

    -- Solo para elementos de perfil circular (tubos — ver
    -- processing/ifc/geometria_proyeccion.py, extraer_dimensiones_circulares).
    -- NULL para todo lo demás. width/height quedan NULL a propósito en
    -- esos elementos: una sección circular no tiene un ancho/alto
    -- distinto del diámetro.
    diameter NUMERIC(18,6),

    quantity NUMERIC(18,6),

    area NUMERIC(18,6),
    volume NUMERIC(18,6),
    weight NUMERIC(18,6),

    -- De cuál de los 5 valores que calcula metrados.py
    -- (lon/area/vol/count/weight) salió el metrado REAL de esta
    -- partida, según su unidad (m->lon, m2->area, m3->vol, kg->weight,
    -- und/otro->count) — no "una fuente por elemento", cada uno de los
    -- 5 valores puede venir de una fuente distinta, esta columna se
    -- queda solo con la del que de verdad importa acá. Valores:
    -- 'tipado' | 'geometrico' | 'texto' | 'default' | 'acero' |
    -- 'acero_diametro' | 'acero_seccion' | NULL (no se pudo resolver
    -- ninguna fuente). Ver docs/roadmap/consolidacion-y-hardening.md
    -- punto 6 y classify.resolver_origen_metrado().
    origen_metrado VARCHAR(20),

    UNIQUE (partida_id, element_id)
);
CREATE INDEX idx_metrado_elements_partida ON metrado_elements (partida_id);
-- GET /ifc-files/:id/elements/:expressId/metrado (ver
-- docs/roadmap/mejoras-backend-post-auditoria.md, punto 1/2) resuelve
-- "dame el metrado de ESTE elemento puntual" sin saber de antemano su
-- partida_id — element_id no era columna líder de ningún índice hasta
-- ahora (solo acompañaba a partida_id en el UNIQUE de arriba).
CREATE INDEX idx_metrado_elements_element ON metrado_elements (element_id);


-- ------------------------------------------------------------
-- TOTALES PRECALCULADOS POR PARTIDA
-- ------------------------------------------------------------
-- Solo existe fila para partidas HOJA (unit IS NOT NULL en
-- metrado_partidas) — las carpetas/categorías no tienen fila acá, no
-- se precalcula ningún rollup hacia arriba (eso, si hace falta, se
-- resuelve con una query aparte más adelante, no guardado).
--
-- No hay columna sub_total: la única noción de "subtotal" real del
-- dominio es la de un GRUPO de elementos con el mismo tag/dimensiones
-- (metrado de un elemento × cantidad de repeticiones), que es un
-- concepto de la vista de detalle (agrupar metrado_elements por tag),
-- no de esta tabla — no se puede precalcular acá sin la lógica de
-- agrupamiento por tag, que todavía no existe.
CREATE TABLE metrado_partida_totals (
    partida_id BIGINT PRIMARY KEY REFERENCES metrado_partidas(partida_id) ON DELETE CASCADE,
    element_count INT NOT NULL DEFAULT 0,
    total NUMERIC(18,6),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ------------------------------------------------------------
-- PROPIEDADES DE LOS ELEMENTOS
-- ------------------------------------------------------------

CREATE TABLE ifc_properties (
    property_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    ifc_file_id BIGINT NOT NULL REFERENCES ifc_files(ifc_file_id) ON DELETE CASCADE,
    property_set TEXT NOT NULL,
    property_name TEXT NOT NULL,
    data_type VARCHAR(50),

    UNIQUE (ifc_file_id, property_set, property_name)
);

CREATE TABLE ifc_property_values (
    value_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    property_id BIGINT NOT NULL REFERENCES ifc_properties(property_id) ON DELETE CASCADE,
    value TEXT NOT NULL,

    UNIQUE (property_id, value),
    UNIQUE (value_id, property_id)
);

CREATE TABLE ifc_element_property_values (
    element_id BIGINT NOT NULL REFERENCES ifc_elements(element_id) ON DELETE CASCADE,
    property_id BIGINT NOT NULL,
    value_id BIGINT NOT NULL,

    PRIMARY KEY (element_id, property_id),
    FOREIGN KEY (value_id, property_id) REFERENCES ifc_property_values(value_id, property_id) ON DELETE CASCADE
);
-- Sin esto, cualquier DELETE que cascadee desde ifc_property_values
-- (borrar un ifc_properties, o el ifc_files entero — pasa en CADA
-- force=true, cada reemplazo de versión de Fase 3, y cada borrado de
-- archivo) tiene que hacer un seq scan de ESTA tabla por cada fila que
-- borra allá — el PK de acá es (element_id, property_id), no sirve
-- para buscar por value_id. Encontrado en vivo probando Fase 4 con un
-- archivo real de 26k elementos: un DELETE que debería ser instantáneo
-- tardó ~2m30s sin este índice.
CREATE INDEX idx_ifc_element_property_values_value_property
    ON ifc_element_property_values (value_id, property_id);


-- ------------------------------------------------------------
-- CATALOGO DE COLUMNAS PREDEFINIDAS
-- ------------------------------------------------------------

CREATE TABLE builtin_field_catalog (
    builtin_field    VARCHAR(30) PRIMARY KEY,
    label_default    VARCHAR(100) NOT NULL,
    data_type        VARCHAR(20) NOT NULL CHECK (data_type IN ('text','numeric','integer')),
    is_aggregate     BOOLEAN NOT NULL DEFAULT FALSE,
    applies_to_group VARCHAR(20) NOT NULL CHECK (
        applies_to_group IN ('identificacion','dimensiones','cantidad','metrado','totales')
    ),
    sort_order       INT NOT NULL DEFAULT 0
);


-- ------------------------------------------------------------
-- PLANTILLAS
-- ------------------------------------------------------------

CREATE TABLE metrado_templates (
    template_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name VARCHAR(150) NOT NULL,
    description TEXT,
    is_system BOOLEAN NOT NULL DEFAULT FALSE,
    is_default BOOLEAN NOT NULL DEFAULT FALSE,  -- la que se auto-selecciona al abrir un IFC procesado, si el usuario no eligió otra antes
    created_by INT REFERENCES users(user_id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (name, created_by)
);
CREATE UNIQUE INDEX idx_un_template_default ON metrado_templates (is_default) WHERE is_default;

CREATE TABLE metrado_template_sets (
    template_set_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    template_id BIGINT NOT NULL REFERENCES metrado_templates(template_id) ON DELETE CASCADE,
    name VARCHAR(150) NOT NULL,
    sort_order INT NOT NULL,
    UNIQUE (template_id, name),
    UNIQUE (template_id, sort_order)
);

CREATE TABLE metrado_template_columns (
    template_column_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    template_set_id BIGINT NOT NULL REFERENCES metrado_template_sets(template_set_id) ON DELETE CASCADE,
    name VARCHAR(150) NOT NULL,
    source_type VARCHAR(30) NOT NULL CHECK ( source_type IN ('builtin', 'ifc_property')),
    builtin_field VARCHAR(30) REFERENCES builtin_field_catalog(builtin_field),
    property_set_name VARCHAR(150),
    property_name VARCHAR(150),
    column_order INT NOT NULL,
    is_visible BOOLEAN NOT NULL DEFAULT TRUE,
    UNIQUE (template_set_id, column_order),

    CHECK (
        (
            source_type = 'builtin'
            AND builtin_field IS NOT NULL
            AND property_set_name IS NULL
            AND property_name IS NULL
        )
        OR
        (
            source_type = 'ifc_property'
            AND builtin_field IS NULL
            AND property_set_name IS NOT NULL
            AND property_name IS NOT NULL
        )
    )
);



-- ============================================================
-- ALMACÉN BIM — inventario/ubicación 3D/kardex (módulo nuevo, ver
-- docs/roadmap/almacen-bim.md y, sobre todo,
-- docs/roadmap/almacen-bim-base-datos.md — ESE documento es el diseño
-- completo con el razonamiento de cada decisión; acá solo se traduce a
-- SQL real, siguiendo la convención del resto de este archivo (PK
-- `_id` + IDENTITY, snake_case, TIMESTAMPTZ, NUMERIC(18,6) para
-- medidas — mismo tipo que ya usa metrado_elements más arriba).
-- Prototipo explorado antes en `prueba-BIM/ALMACEN-BIM/`.
--
-- Corregido: la primera versión de este bloque tenía TODO en español
-- (tablas y columnas) — inconsistente con el resto de este archivo,
-- donde tabla y columna son SIEMPRE inglés (`created_at`, `name`,
-- `code`...), salvo jerga de dominio genuinamente intraducible
-- (`metrado`, `partida`, `elemento_conjunto`, acá `ruc`/`dni`) o
-- valores de dato tipo enum que el usuario ve/tipea en español (mismo
-- criterio que `project_invitations.status IN ('pendiente',...)`).
-- Reescrito entero en inglés — el nombre del MÓDULO en sí
-- (`modules.code = 'almacen'`, `modules.name = 'ALMACÉN BIM'`, ver
-- system-data.sql) sigue en español a propósito: es el nombre real del
-- módulo/producto, mismo criterio que `METRADOS_MODULE_CODE` en el
-- backend.
-- ============================================================

-- ------------------------------------------------------------
-- 1. Ubicación física: warehouse (la "casa") > rack > bin
-- ------------------------------------------------------------

-- Plantilla VISUAL (colores + cuántos niveles admite un rack adentro)
-- — nunca tamaño, eso lo define cada `warehouses` con sus propias
-- esquinas. Catálogo casi-inmutable: solo se audita cuándo se agregó,
-- no quién/cuándo se editó (ver almacen-bim-base-datos.md, sección 5).
CREATE TABLE warehouse_styles (
    warehouse_style_id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name VARCHAR(100) NOT NULL CHECK (LENGTH(TRIM(name)) > 0),
    -- '#RRGGBB' exacto (7 caracteres: '#' + 6 hex) — sin este CHECK,
    -- VARCHAR(7) solo limita el largo, no el formato: dejaría pasar
    -- cualquier texto de 7 caracteres como si fuera un color válido.
    roof_color VARCHAR(7) NOT NULL CHECK (roof_color ~ '^#[0-9A-Fa-f]{6}$'),
    wall_color VARCHAR(7) NOT NULL CHECK (wall_color ~ '^#[0-9A-Fa-f]{6}$'),
    wall_frame_color VARCHAR(7) NOT NULL CHECK (wall_frame_color ~ '^#[0-9A-Fa-f]{6}$'),
    max_level INT NOT NULL CHECK (max_level > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    -- Soft-delete (ver sección 5.1.2 del diseño): un warehouse_style en
    -- uso no se puede borrar de motor (ver ON DELETE RESTRICT en
    -- warehouses.warehouse_style_id más abajo) ni tampoco dar de baja
    -- sin antes cambiarle el estilo a los warehouses que lo usan — eso
    -- lo valida la aplicación, no una FK (cruzaría a otra fila de otra
    -- tabla con una condición, no una simple existencia).
    deleted_at TIMESTAMPTZ
);

-- "La casa": el rectángulo real del plano. project_id usa CASCADE
-- (mismo criterio que TODO lo demás que cuelga de un proyecto en este
-- archivo — files.project_id, ifc_documents.project_id, etc.): si se
-- borra el proyecto entero, se borra con él.
CREATE TABLE warehouses (
    warehouse_id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    project_id INT NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE,
    -- RESTRICT: no se puede borrar de motor un estilo que algún
    -- warehouse sigue usando (ver 5.1.1 del diseño).
    warehouse_style_id INT NOT NULL REFERENCES warehouse_styles(warehouse_style_id) ON DELETE RESTRICT,
    name VARCHAR(100) NOT NULL CHECK (LENGTH(TRIM(name)) > 0),
    corner1_x NUMERIC(18,6) NOT NULL,
    corner1_z NUMERIC(18,6) NOT NULL,
    corner2_x NUMERIC(18,6) NOT NULL,
    corner2_z NUMERIC(18,6) NOT NULL,
    -- Invariante de la propia fila (no coherencia ENTRE niveles de la
    -- jerarquía, eso el sistema no lo fuerza — ver nota de
    -- almacen-bim-base-datos.md 1.2): un footprint de área cero no es
    -- un warehouse válido bajo ningún criterio.
    CHECK (corner1_x <> corner2_x AND corner1_z <> corner2_z),
    -- Valores en español a propósito (dato real, no identificador de
    -- esquema — mismo criterio que project_invitations.status): a qué
    -- pared va la puerta del modelo 3D.
    direction VARCHAR(10) NOT NULL CHECK (direction IN ('norte','sur','este','oeste')),
    -- Puramente geométrica (|corner2_x-corner1_x| × |corner2_z-corner1_z|),
    -- la recalcula la aplicación cada vez que cambian las esquinas —
    -- columna real para no recalcularla en cada listado/detalle. Con
    -- el CHECK de esquinas de arriba (área ≠ 0) esto ya no puede dar
    -- 0, pero se guarda el invariante acá también, explícito.
    area_m2 NUMERIC(18,6) NOT NULL CHECK (area_m2 > 0),
    -- Espacio interior utilizable — INDEPENDIENTE del footprint de
    -- arriba, a propósito (confirmado explícito: "una casa chica por
    -- fuera puede tener mucho espacio adentro", no se deriva de
    -- corner1/corner2). NO tocar esto para "derivarlo" del footprint
    -- sin que se pida de nuevo.
    grid_width INT NOT NULL CHECK (grid_width > 0),
    grid_depth INT NOT NULL CHECK (grid_depth > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by INT NOT NULL REFERENCES users(user_id),
    updated_at TIMESTAMPTZ,
    updated_by INT REFERENCES users(user_id),
    deleted_at TIMESTAMPTZ
);
-- Único dentro del proyecto, pero SOLO entre los activos — un
-- warehouse dado de baja no debe bloquear reusar su nombre después
-- (mismo espíritu que idx_un_project_cover/idx_un_template_default:
-- unicidad condicional con un índice parcial, no un UNIQUE plano).
CREATE UNIQUE INDEX idx_un_warehouses_name_active ON warehouses (project_id, name) WHERE deleted_at IS NULL;
-- Listado de warehouses de un proyecto — patrón idéntico a
-- idx_projects_owner_id/idx_files_project_id de más arriba.
CREATE INDEX idx_warehouses_project_id ON warehouses (project_id);

-- El rack vive DENTRO de la grilla interior del warehouse (bay/level, nunca metros —
-- a diferencia de warehouses.corner1/corner2, que sí son un footprint real, ver esa
-- tabla). `bays` (cuántas bahías tiene, a lo largo del eje X local) y `depth` (cuántas
-- casillas de profundidad, a lo largo del eje Z local: 1 = una cara, 2 = doble cara)
-- son datos PROPIOS, tan directos como `levels` — nadie los deriva dividiendo nada por
-- ninguna constante de la aplicación (eso es justo lo que se sacó de acá: un estante
-- real no viene en múltiplos de un "cubo" fijo del sistema, viene en el tamaño que el
-- fabricante o el frontend decidan, y esa forma no es asunto de este backend).
-- `corner1_x/z` y `corner2_x/z` (índices ENTEROS de la grilla, LOCALES al warehouse, no
-- coordenadas absolutas ni metros) le dicen a quien lee dónde arranca el estante y,
-- junto con `bays`/`depth`, hacia qué esquina llega — se validan en la aplicación (no
-- acá) contra `bays`/`depth`: la diferencia en X tiene que ser exactamente `bays` y la
-- diferencia en Z exactamente `depth` (con enteros esto es una resta exacta, sin
-- ninguna tolerancia de coma flotante que hiciera falta antes).
CREATE TABLE racks (
    rack_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    -- RESTRICT: no se puede borrar de motor un warehouse que todavía
    -- tiene CUALQUIER rack (5.1.1) — hay que borrar/mover todos sus
    -- racks primero, de abajo hacia arriba.
    warehouse_id INT NOT NULL REFERENCES warehouses(warehouse_id) ON DELETE RESTRICT,
    name VARCHAR(100) NOT NULL CHECK (LENGTH(TRIM(name)) > 0),
    corner1_x INT NOT NULL,
    corner1_z INT NOT NULL,
    corner2_x INT NOT NULL,
    corner2_z INT NOT NULL,
    CHECK (corner1_x <> corner2_x AND corner1_z <> corner2_z),
    bays INT NOT NULL CHECK (bays > 0),
    -- 1 (una cara) o 2 (doble cara) — nunca más: con 3+ la fila del medio queda sin
    -- cara accesible.
    depth INT NOT NULL CHECK (depth IN (1, 2)),
    levels INT NOT NULL CHECK (levels > 0),
    -- Cuál de las 2 caras (mismo dominio 0/1 que bins.face más abajo)
    -- es la accesible/abierta — sirve para el día que se diseñe un
    -- rack "cerrado" tipo cajón con profundidad=1 (pared de fondo, no
    -- abierto por las 2 caras como el rack de hoy). Con profundidad=2
    -- el dato no tiene efecto práctico pero se llena igual, por
    -- consistencia de esquema. El nombre visible de cada valor (ej.
    -- "norte"/"sur" respecto al rack) es decisión del frontend, no de
    -- esta columna.
    direction INT NOT NULL CHECK (direction IN (0, 1)),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by INT NOT NULL REFERENCES users(user_id),
    updated_at TIMESTAMPTZ,
    updated_by INT REFERENCES users(user_id),
    deleted_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX idx_un_racks_name_active ON racks (warehouse_id, name) WHERE deleted_at IS NULL;
-- Listado de racks de un warehouse — se consulta cada vez que se abre
-- un warehouse en el visor.
CREATE INDEX idx_racks_warehouse_id ON racks (warehouse_id);

CREATE TABLE bins (
    bin_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    -- RESTRICT: no se puede borrar de motor un rack que todavía tiene
    -- CUALQUIER bin (5.1.1) — en la práctica un rack siempre tiene
    -- bins (se generan solas al crearlo), así que esto bloquea el
    -- hard-delete salvo que se borren antes una por una (lo cual, a su
    -- vez, cada una se bloquea sola si tiene contenido o participa de
    -- un merge — ver más abajo).
    rack_id BIGINT NOT NULL REFERENCES racks(rack_id) ON DELETE RESTRICT,
    bay INT NOT NULL CHECK (bay >= 0),
    level INT NOT NULL CHECK (level >= 0),
    -- 0 = una cara, 1 = la otra — solo tiene sentido real si la
    -- profundidad derivada del rack = 2, pero se guarda siempre en 0
    -- para consistencia cuando profundidad = 1.
    face INT NOT NULL CHECK (face IN (0, 1)),
    -- Coordenada estructural generada sola (ej. "A1 · nivel 1") — el
    -- formato exacto lo arma el frontend al crear la fila. Mismo CHECK
    -- de no-vacío que el resto de los "nombre" de este archivo (se
    -- había quedado afuera acá porque estas 2 columnas nunca las llena
    -- un formulario de alta, solo insertBinsForRack — pero igual hay
    -- que blindarlas, location_label es la identidad legible de la
    -- casilla).
    location_label VARCHAR(100) NOT NULL CHECK (LENGTH(TRIM(location_label)) > 0),
    -- Por defecto = location_label, pero editable y PUEDE repetirse (a
    -- diferencia de location_label, que es la coordenada real) — por
    -- eso no lleva ningún UNIQUE.
    name VARCHAR(100) NOT NULL CHECK (LENGTH(TRIM(name)) > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    -- Cuándo se editó `name` por última vez — no hay updated_by acá a
    -- propósito, no estaba en el diseño (que sí lo pide para
    -- warehouses/racks/products/categories) y renombrar un bin es una
    -- edición mucho más liviana que las de esas otras tablas.
    updated_at TIMESTAMPTZ,
    deleted_at TIMESTAMPTZ,
    -- Identidad estructural: dos bins del mismo rack no pueden ocupar
    -- la misma posición. A diferencia del nombre "humano" de
    -- warehouse/rack, esto NO se relaja para bajas lógicas (un bin
    -- dado de baja sigue ocupando su posición física real, reactivarlo
    -- es lo esperado, no crear uno segundo en el mismo lugar).
    UNIQUE (rack_id, bay, level, face)
);
-- El rango válido de bay/level/face según las dimensiones del rack que
-- lo contiene (0 <= bay < ancho derivado, 0 <= level < levels, 0 <=
-- face < profundidad derivada) se valida en la aplicación antes del
-- INSERT — cruza a otra tabla (racks), no es un CHECK de SQL puro (ver
-- diseño 1.4).
CREATE INDEX idx_bins_rack_id ON bins (rack_id);


-- ------------------------------------------------------------
-- 2. Catálogo de productos
-- ------------------------------------------------------------

-- Para esta versión son EXACTAMENTE 3 filas por proyecto, cerradas —
-- Partida (fija) y Materiales/Equipo (relacionales → Partida). La
-- tabla queda genérica a propósito para el día que se habilite crear
-- categorías nuevas (Fase 5 del roadmap de ejecución, a futuro) pero
-- la regla de HOY (nada de crear otra desde la app) es 100% de
-- aplicación — nada acá lo impide a nivel de motor.
CREATE TABLE categories (
    category_id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    project_id INT NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE,
    name VARCHAR(100) NOT NULL CHECK (LENGTH(TRIM(name)) > 0),
    -- Valores en español a propósito (dato real de negocio: "fija" vs.
    -- "relacional", mismo criterio que warehouses.direction).
    type VARCHAR(20) NOT NULL CHECK (type IN ('fijo', 'relacional')),
    -- Ambas NULL si type='fijo'; ambas obligatorias en la aplicación
    -- si type='relacional' (el CHECK de abajo solo liga prefix a
    -- base_category_id entre sí, no al type — cruzar type+2 columnas
    -- en un solo CHECK ya es más frágil de leer que validarlo en
    -- código, y de cualquier forma para esta versión las 3 filas están
    -- fijas de antemano, no las arma un usuario a mano).
    -- Se concatena directo en products.code como `prefix-código`
    -- (ver esa tabla) — mayúsculas/dígitos, sin espacios ni guion
    -- propio (el guion ya lo pone la aplicación al armar el code, uno
    -- adentro del prefix rompería poder distinguirlos a simple vista).
    -- 10 en vez de un VARCHAR(20) genérico: los 2 prefijos reales de
    -- hoy ('MAT', 'EQ', ver system-data.sql) son de 2-3 caracteres, no
    -- hay ningún prefijo de catálogo real que necesite más de 10.
    prefix VARCHAR(10) CHECK (prefix IS NULL OR prefix ~ '^[A-Z0-9]{1,10}$'),
    -- RESTRICT: no se puede borrar de motor una categoría que es la
    -- base de otra (5.1.1).
    base_category_id INT REFERENCES categories(category_id) ON DELETE RESTRICT,
    CHECK ((prefix IS NULL) = (base_category_id IS NULL)),
    -- Contador de display_id por categoría, embebido acá — cada
    -- categoría ya pertenece a un solo proyecto, una tabla aparte para 1
    -- columna no se justifica (diseño 2.1, [decisión]). El incremento
    -- SIEMPRE tiene que hacerse en la misma transacción que el INSERT
    -- del producto nuevo (leer, sumar 1, guardar, atómico) — si no, dos
    -- altas simultáneas se pisan el mismo display_id. Eso es
    -- responsabilidad del código de la aplicación, no de esta columna.
    -- Renombrado de `next_tag`: "tag" no decía nada de que esto es el
    -- ID que se muestra al usuario en el frontend (encabezado "ID"),
    -- ni de que es propio del sistema (nada que ver con el `tag` de
    -- Revit que sí usa metrado_elements/ifc_elements, un campo
    -- completamente distinto).
    next_display_id INT NOT NULL DEFAULT 1 CHECK (next_display_id > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by INT NOT NULL REFERENCES users(user_id),
    updated_at TIMESTAMPTZ,
    updated_by INT REFERENCES users(user_id),
    deleted_at TIMESTAMPTZ
);
-- No estaba pedido explícito, pero evita duplicar sin querer el mismo
-- nombre de categoría dentro de un proyecto — mismo criterio de
-- "único mientras esté activo" que warehouses/racks. [decisión mía]
CREATE UNIQUE INDEX idx_un_categories_name_active ON categories (project_id, name) WHERE deleted_at IS NULL;

-- Catálogo de modelos 3D reales (Almacén BIM) — a propósito NO es una
-- tabla de extensión de `files` (a diferencia de la primera versión de
-- este diseño): un modelo 3D es del USUARIO que lo sube, no de un
-- proyecto, y `files` es SIEMPRE de un proyecto en el resto de esta
-- app (IFC, Excel, documentos) — forzar esto ahí adentro habría
-- significado tocar una tabla que usan muchos módulos para servir a un
-- caso nuevo y angosto. Mismo criterio que ya usa `users.
-- profile_picture_path` (tampoco pasa por `files`, tiene su propio
-- guardado — ver utils/avatar.ts): cuando el dueño real es un usuario
-- y no un proyecto, se guarda aparte.
--
-- Visibilidad (sin tabla de relación — se resuelve con estas 2
-- columnas + un JOIN a products, ver model-3d-asset.service.ts):
--   1) `owner_id = <yo>` — mi propia biblioteca personal.
--   2) `is_system = true` — repositorio del sistema, visible siempre.
--   3) ya usado en algún producto del proyecto que estoy mirando
--      (join a products.model_3d_asset_id) — se resuelve al vuelo, no
--      es una columna de acá.
CREATE TABLE model_3d_assets (
    model_3d_asset_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name VARCHAR(150) NOT NULL CHECK (LENGTH(TRIM(name)) > 0),
    -- El único código real que abre esto (GLTFLoader, en
    -- prueba-BIM/ALMACEN-BIM/app.html) solo sabe cargar estos 2.
    format VARCHAR(20) NOT NULL CHECK (format IN ('glb', 'gltf')),
    -- Ubicación real en disco — privada, nunca se expone tal cual al
    -- cliente (se sirve vía GET .../model-3d-assets/:id/content, con
    -- el mismo chequeo de visibilidad de arriba en CADA pedido, nunca
    -- una URL firmada: acá el archivo puede vivir mucho tiempo y
    -- reusarse en muchos productos/proyectos, una URL que vence a los
    -- 5 minutos no tiene sentido para este caso).
    file_path TEXT NOT NULL,
    -- SIEMPRE alguien real, incluso para un modelo de sistema (lo sube
    -- un usuario que en ese momento es admin — ver is_system abajo).
    owner_id INT NOT NULL REFERENCES users(user_id),
    -- CONGELADO al momento de subir (¿el que lo sube es admin de la
    -- app EN ESE MOMENTO?) — nunca se recalcula después. Mismo
    -- criterio ya usado en `products.is_fixed`: si más adelante a esa
    -- persona le cambian el rol, este modelo YA subido no se mueve del
    -- repositorio del sistema ni al revés — evita que el repositorio
    -- "pierda" contenido por un cambio de rol de otra persona, sin
    -- necesitar ningún candado especial sobre el sistema de roles.
    is_system BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_model_3d_assets_owner_id ON model_3d_assets (owner_id);

-- Si la categoría es relacional, `code` es la concatenación completa
-- (prefix + código de la partida) YA guardada acá — no se arma con un
-- JOIN en cada lectura. `base_product_code` guarda aparte el código de
-- la partida relacionada, para saber a cuál pertenece sin parsear
-- `code`.
CREATE TABLE products (
    product_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    project_id INT NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE,
    -- RESTRICT: no se puede borrar de motor una categoría que todavía
    -- tiene algún producto (5.1.1).
    category_id INT NOT NULL REFERENCES categories(category_id) ON DELETE RESTRICT,
    code VARCHAR(100) NOT NULL CHECK (LENGTH(TRIM(code)) > 0),
    -- Copia de `categories.type = 'fijo'` en el momento de crear ESTE
    -- producto (fijo, nunca se recalcula) — SOLO existe para que el
    -- índice único condicional de más abajo pueda filtrar por esto:
    -- Postgres no permite que el WHERE de un índice mire una columna
    -- de OTRA tabla (categories), tiene que ser una columna propia.
    -- Regla de negocio real (confirmada): un `code` de categoría FIJA
    -- tiene que ser único (es la identidad real de una Partida); uno
    -- de categoría RELACIONAL puede repetirse — varios Materiales/
    -- Equipos distintos pueden relacionarse con la MISMA Partida, y
    -- como el código de un relacional es únicamente
    -- `prefix-códigoDeLaPartida` (sin nada que distinga uno de otro),
    -- es esperable que se repita.
    is_fixed BOOLEAN NOT NULL,
    -- Solo si la categoría es relacional. A propósito NO es una FK
    -- real a products.code (acoplaría fuerte para evitar un JOIN que
    -- de cualquier forma casi no se usa) — la aplicación valida que
    -- matchee el código de algún producto con categories.type='fijo'.
    base_product_code VARCHAR(100) CHECK (base_product_code IS NULL OR LENGTH(TRIM(base_product_code)) > 0),
    -- Valor de categories.next_display_id en el momento de crear ESTE
    -- producto — snapshot, no se recalcula después. Renombrado de
    -- `tag`: es el ID que ve el usuario (encabezado "ID" en el
    -- frontend), un correlativo propio de este sistema por categoría —
    -- "tag" confundía porque no tiene ninguna relación con el `tag` de
    -- Revit que sí usa metrado_elements/ifc_elements (campo distinto,
    -- de otro módulo).
    display_id INT NOT NULL CHECK (display_id > 0),
    name VARCHAR(200) NOT NULL CHECK (LENGTH(TRIM(name)) > 0),
    -- Normalizada a minúsculas por la aplicación antes de guardar.
    -- Texto libre a propósito, NO un enum cerrado — mismo criterio que
    -- ya usa `metrado_partidas.unit` (línea ~502 de este archivo): las
    -- unidades de obra real (m, m2, m3, kg, und, glb, viaje, bls...)
    -- varían demasiado entre proyectos/proveedores para forzar un
    -- catálogo fijo, ninguna otra tabla de este sistema lo hace.
    unit VARCHAR(20) NOT NULL CHECK (LENGTH(TRIM(unit)) > 0),
    -- Modelo 3D asignado — NULL = todavía sin modelo. Referencia una
    -- fila real de `model_3d_assets` (archivo real en `files` +
    -- formato + dueño) — nunca un path/formato sueltos acá. Corregido:
    -- la primera versión de este campo era un `model_3d_path` de texto
    -- libre, sin ningún archivo real detrás cuando se marcaba como
    -- "subido". Error real, no de estilo: un producto "con modelo"
    -- tiene que apuntar a algo que de verdad existe.
    -- RESTRICT: no se puede borrar de motor un asset que todavía es el
    -- modelo de algún producto (5.1.1) — hay que sacarlo del producto
    -- primero.
    model_3d_asset_id BIGINT REFERENCES model_3d_assets(model_3d_asset_id) ON DELETE RESTRICT,
    -- Cuándo se le asignó el modelo ACTUAL a ESTE producto — distinto
    -- de model_3d_assets.created_at (cuándo se subió/creó el asset en
    -- sí, que puede ser antes y reusarse en varios productos).
    model_3d_assigned_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by INT NOT NULL REFERENCES users(user_id),
    updated_at TIMESTAMPTZ,
    updated_by INT REFERENCES users(user_id),
    deleted_at TIMESTAMPTZ
);
-- Único mientras esté activo — pero SOLO entre productos de categoría
-- fija (`is_fixed`, ver comentario en la columna). Un código
-- relacional repetido entre varios Materiales/Equipos de la misma
-- Partida no rompe nada: la identidad real de la fila sigue siendo
-- `product_id`, todo lo demás (bin_contents, goods_receipt_items,
-- inventory_movements...) referencia ese id, nunca el código.
CREATE UNIQUE INDEX idx_un_products_code_active ON products (project_id, code) WHERE deleted_at IS NULL AND is_fixed;
CREATE INDEX idx_products_project_id ON products (project_id);
-- "Productos relacionados" (una Partida → sus Materiales/Equipos) —
-- Catálogo, endpoint de detalle (ver Fase 3 del roadmap).
CREATE INDEX idx_products_category_id ON products (category_id);
CREATE INDEX idx_products_model_3d_asset_id ON products (model_3d_asset_id);
-- Stock total y ubicación principal (SUM/MAX sobre bin_contents) NO
-- son columnas acá — se calculan siempre en el momento.


-- ------------------------------------------------------------
-- 3. Contenido guardado
-- ------------------------------------------------------------

CREATE TABLE bin_contents (
    bin_content_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    -- Exactamente uno de los dos (ver CHECK abajo) — RESTRICT en
    -- ambos: no se puede borrar de motor un bin/grupo fusionado que
    -- todavía tiene contenido acá, sin importar la cantidad (la
    -- validación linda de "solo bloquea si cantidad > 0", para el
    -- mensaje de error al usuario, es de la aplicación — el motor es
    -- más estricto a propósito, nunca pierde ni una fila con
    -- quantity=0 en silencio).
    bin_id BIGINT REFERENCES bins(bin_id) ON DELETE RESTRICT,
    bin_merge_group_id BIGINT,
    -- RESTRICT: no se puede borrar de motor un producto que todavía
    -- tiene contenido guardado en algún lado.
    product_id BIGINT NOT NULL REFERENCES products(product_id) ON DELETE RESTRICT,
    quantity NUMERIC(18,6) NOT NULL CHECK (quantity >= 0),
    position_x NUMERIC(18,6) NOT NULL DEFAULT 0,
    position_y NUMERIC(18,6) NOT NULL DEFAULT 0,
    position_z NUMERIC(18,6) NOT NULL DEFAULT 0,
    rotation_x NUMERIC(18,6) NOT NULL DEFAULT 0,
    rotation_y NUMERIC(18,6) NOT NULL DEFAULT 0,
    rotation_z NUMERIC(18,6) NOT NULL DEFAULT 0,
    -- Sin CHECK de rango en rotation_x/y/z a propósito: todavía no hay
    -- ningún endpoint que las escriba (columnas preparadas para el
    -- posicionamiento fino a futuro, ver comentario de bin_merge_groups
    -- más abajo) y no está definido si van a guardarse en grados o
    -- radianes — forzar un rango ahora sería adivinar. scale sí tiene
    -- un invariante universal e independiente de esa decisión: un
    -- factor de escala 0 o negativo no es un objeto 3D válido bajo
    -- ningún criterio.
    scale NUMERIC(18,6) CHECK (scale IS NULL OR scale > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by INT NOT NULL REFERENCES users(user_id),
    -- Última vez que cambió la cantidad acá (se va sumando/restando
    -- con Ingresos/Vales de Salida).
    updated_at TIMESTAMPTZ,
    CHECK ((bin_id IS NOT NULL) <> (bin_merge_group_id IS NOT NULL))
);
CREATE INDEX idx_bin_contents_bin_id ON bin_contents (bin_id);
-- Stock total y ubicación principal de un producto (diseño 2.2) hacen
-- SUM/MAX sobre esta tabla filtrando por product_id — el cálculo
-- central de todo el Catálogo.
CREATE INDEX idx_bin_contents_product_id ON bin_contents (product_id);

-- A futuro, NO se implementa todavía (hoy cada bin es un espacio
-- separado) — ver diseño 3.2. La tabla se crea igual ahora porque
-- bin_contents.bin_merge_group_id ya referencia esto arriba.
CREATE TABLE bin_merge_groups (
    bin_merge_group_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY
);
ALTER TABLE bin_contents
    ADD CONSTRAINT fk_bin_contents_merge_group
    FOREIGN KEY (bin_merge_group_id) REFERENCES bin_merge_groups(bin_merge_group_id) ON DELETE RESTRICT;

CREATE TABLE bin_merge_members (
    bin_merge_member_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    -- Compositiva: si se borra el grupo (todavía sin contenido, o ya
    -- se validó que no tiene), sus filas de membresía se van con él.
    bin_merge_group_id BIGINT NOT NULL REFERENCES bin_merge_groups(bin_merge_group_id) ON DELETE CASCADE,
    -- RESTRICT: no se puede borrar de motor un bin que participa de un
    -- grupo fusionado (5.1.1).
    bin_id BIGINT NOT NULL REFERENCES bins(bin_id) ON DELETE RESTRICT,
    UNIQUE (bin_id)
);


-- ------------------------------------------------------------
-- 4. Movimientos — Goods Receipt (ingreso) y Goods Issue (vale de
--    salida), simétricos, + Kardex (inventory movements)
-- ------------------------------------------------------------

-- ------------------------------------------------------------
-- Proveedores (por proyecto) — Fase 2 de
-- docs/almacen-ingreso-productos/05-roadmap.md
-- ------------------------------------------------------------
-- Un proveedor pertenece a UN proyecto: no hay catálogo global (cada
-- proyecto puede ser una obra/cliente distinto, y aunque dos proyectos
-- tengan el mismo RUC en el mundo real, cada uno mantiene su registro).
-- El RUC y la razón social viven SOLO acá: los documentos (ingresos hoy;
-- órdenes de compra, cotizaciones y facturas después) referencian
-- supplier_id y nunca repiten el RUC ni el nombre. Editar el nombre
-- cambia lo que muestran los documentos antiguos (no se copia en cada
-- uno); el RUC solo se puede cambiar mientras el proveedor no tenga
-- documentos (regla de la aplicación, no del esquema).
CREATE TABLE suppliers (
    supplier_id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    project_id INT NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE,
    -- RUC = "Registro Único de Contribuyentes", el identificador
    -- tributario peruano (lo asigna SUNAT) — jerga de dominio
    -- intraducible (mismo criterio que `metrado`/`partida`), no un
    -- nombre de columna traducible. Formato REAL, no genérico: SIEMPRE
    -- 11 dígitos numéricos exactos (2 dígitos de tipo de contribuyente
    -- + 8 de cuerpo + 1 dígito verificador) — nunca letras, guiones ni
    -- espacios, nunca menos ni más de 11. El dígito verificador
    -- (checksum módulo 11 con pesos fijos) NO se valida acá a propósito:
    -- implementarlo mal en un CHECK de SQL rechazaría RUCs reales
    -- válidos, un daño peor que no validarlo — si hace falta a futuro,
    -- con una referencia/librería confiable en la aplicación, no
    -- adivinado en el esquema.
    ruc VARCHAR(11) NOT NULL CHECK (ruc ~ '^\d{11}$'),
    -- Razón social tal como figura en los documentos.
    name VARCHAR(200) NOT NULL CHECK (LENGTH(TRIM(name)) > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by INT NOT NULL REFERENCES users(user_id),
    updated_at TIMESTAMPTZ,
    updated_by INT REFERENCES users(user_id),
    deleted_at TIMESTAMPTZ
);
-- Único mientras esté activo. También sirve para buscar por RUC dentro de
-- un proyecto (project_id es su columna líder), por eso no hay un índice
-- aparte solo por project_id.
CREATE UNIQUE INDEX idx_un_suppliers_ruc_active ON suppliers (project_id, ruc) WHERE deleted_at IS NULL;

-- Requerimiento: primer documento de la cadena de trazabilidad (Fase 3 de
-- docs/almacen-ingreso-productos/05-roadmap.md). Es el pedido de "la obra
-- necesita estos materiales"; NO mueve stock ni compra nada. Se conserva
-- con baja lógica (auditoría): dar de baja borra además su archivo
-- escaneado (ver purchase-requisition.service.ts).
CREATE TABLE purchase_requisitions (
    purchase_requisition_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    project_id INT NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE,
    -- Número tal como figura en el documento de la empresa (no hay formato
    -- estándar: cada empresa numera distinto, "REQ-001", "RQ-2026-0034"…),
    -- por eso solo se exige que no esté vacío.
    number VARCHAR(30) NOT NULL CHECK (LENGTH(TRIM(number)) > 0),
    requisition_date DATE NOT NULL,
    -- Quién lo pidió: persona o área, como texto (no siempre es un usuario
    -- del sistema).
    requester VARCHAR(150) NOT NULL CHECK (LENGTH(TRIM(requester)) > 0),
    notes VARCHAR(1000) CHECK (notes IS NULL OR LENGTH(TRIM(notes)) > 0),
    -- Escaneo/foto del documento físico, en `files` (módulo almacen). NULL =
    -- registrado, archivo pendiente. RESTRICT: un archivo en uso no se
    -- borra desde files; se reemplaza o quita desde el documento. El
    -- índice único garantiza un archivo por documento.
    file_id BIGINT REFERENCES files(file_id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by INT NOT NULL REFERENCES users(user_id),
    updated_at TIMESTAMPTZ,
    updated_by INT REFERENCES users(user_id),
    deleted_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX idx_un_purchase_requisitions_number_active
    ON purchase_requisitions (project_id, number) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX idx_un_purchase_requisitions_file_id
    ON purchase_requisitions (file_id) WHERE file_id IS NOT NULL;

CREATE TABLE purchase_requisition_items (
    purchase_requisition_item_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    -- Compositiva: una línea no existe sin su requerimiento.
    purchase_requisition_id BIGINT NOT NULL REFERENCES purchase_requisitions(purchase_requisition_id) ON DELETE CASCADE,
    -- Siempre un producto real del catálogo: así toda la cadena (hasta la
    -- ubicación) apunta a algo que existe. Si el producto aún no existe, se
    -- crea antes en el catálogo (lo guía el frontend). El texto libre va en
    -- `description`. RESTRICT: no se borra de motor un producto que algún
    -- requerimiento pidió.
    product_id BIGINT NOT NULL REFERENCES products(product_id) ON DELETE RESTRICT,
    -- Descripción tal como dice el documento (siempre, aunque haya producto).
    description VARCHAR(300) NOT NULL CHECK (LENGTH(TRIM(description)) > 0),
    quantity_requested NUMERIC(18,6) NOT NULL CHECK (quantity_requested > 0),
    -- Precio ESTIMADO (no es precio de compra; ese vive en cotización/factura).
    estimated_unit_price NUMERIC(18,6) CHECK (estimated_unit_price IS NULL OR estimated_unit_price >= 0)
);
CREATE INDEX idx_purchase_requisition_items_requisition_id ON purchase_requisition_items (purchase_requisition_id);
CREATE INDEX idx_purchase_requisition_items_product_id ON purchase_requisition_items (product_id);

-- Cotización: un proveedor responde a UN requerimiento con precios (Fase 4 de
-- docs/almacen-ingreso-productos/05-roadmap.md). Un requerimiento puede tener
-- varias cotizaciones y cada una cubre solo algunas de sus líneas. Todavía no
-- elige a quién comprar (eso es la orden de compra). Los montos son los que
-- dice el documento: no se convierten ni se recalculan.
CREATE TABLE quotations (
    quotation_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    project_id INT NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE,
    supplier_id INT NOT NULL REFERENCES suppliers(supplier_id) ON DELETE RESTRICT,
    -- A qué requerimiento responde. RESTRICT: no se borra de motor un
    -- requerimiento con cotizaciones (vaciar Almacén las borra antes).
    purchase_requisition_id BIGINT NOT NULL REFERENCES purchase_requisitions(purchase_requisition_id) ON DELETE RESTRICT,
    -- Número de la cotización tal como lo puso el proveedor (formato libre).
    number VARCHAR(30) NOT NULL CHECK (LENGTH(TRIM(number)) > 0),
    quotation_date DATE NOT NULL,
    -- Moneda del documento (solo para dejar constancia, no hay conversión):
    -- lista cerrada; agregar otra es cambiar este CHECK y su espejo en Zod.
    currency VARCHAR(3) NOT NULL CHECK (currency IN ('PEN', 'USD')),
    commercial_terms VARCHAR(1000) CHECK (commercial_terms IS NULL OR LENGTH(TRIM(commercial_terms)) > 0),
    -- Hasta cuándo vale la oferta.
    valid_until DATE,
    -- Total tal como figura en el documento (NULL = no lo indica). No se
    -- compara con la suma de las líneas: la respuesta trae ambos.
    total_amount NUMERIC(18,6) CHECK (total_amount IS NULL OR total_amount >= 0),
    file_id BIGINT REFERENCES files(file_id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by INT NOT NULL REFERENCES users(user_id),
    updated_at TIMESTAMPTZ,
    updated_by INT REFERENCES users(user_id),
    deleted_at TIMESTAMPTZ,
    CONSTRAINT chk_quotations_valid_until CHECK (valid_until IS NULL OR valid_until >= quotation_date)
);
-- Una misma cotización (proveedor + número) no se registra dos veces.
CREATE UNIQUE INDEX idx_un_quotations_number_active
    ON quotations (project_id, supplier_id, number) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX idx_un_quotations_file_id ON quotations (file_id) WHERE file_id IS NOT NULL;
CREATE INDEX idx_quotations_supplier_id ON quotations (supplier_id);
CREATE INDEX idx_quotations_purchase_requisition_id ON quotations (purchase_requisition_id);

CREATE TABLE quotation_items (
    quotation_item_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    quotation_id BIGINT NOT NULL REFERENCES quotations(quotation_id) ON DELETE CASCADE,
    -- Línea del requerimiento que se cotiza (la relación es POR LÍNEA). Que
    -- sea de ESTE requerimiento lo valida el servicio. RESTRICT: una línea
    -- cotizada no se borra de motor.
    purchase_requisition_item_id BIGINT NOT NULL
        REFERENCES purchase_requisition_items(purchase_requisition_item_id) ON DELETE RESTRICT,
    -- Producto real del catálogo: hoy siempre el de la línea del requerimiento
    -- (el servicio lo exige; relajarlo después es quitar esa validación).
    product_id BIGINT NOT NULL REFERENCES products(product_id) ON DELETE RESTRICT,
    -- Texto tal como lo dice la cotización (snapshot).
    description VARCHAR(300) NOT NULL CHECK (LENGTH(TRIM(description)) > 0),
    quantity_quoted NUMERIC(18,6) NOT NULL CHECK (quantity_quoted > 0),
    -- Solo si el documento lo muestra: hay cotizaciones que dan únicamente el
    -- total de la línea ("20 kg a S/ 340"). NULL = no figura.
    unit_price NUMERIC(18,6) CHECK (unit_price IS NULL OR unit_price >= 0),
    discount_amount NUMERIC(18,6) CHECK (discount_amount IS NULL OR discount_amount >= 0),
    tax_amount NUMERIC(18,6) CHECK (tax_amount IS NULL OR tax_amount >= 0),
    -- Monto de la línea tal como figura en el documento. No se valida contra
    -- precio x cantidad (los proveedores redondean distinto).
    line_total NUMERIC(18,6) NOT NULL CHECK (line_total >= 0),
    notes VARCHAR(500) CHECK (notes IS NULL OR LENGTH(TRIM(notes)) > 0),
    -- Una cotización no cotiza dos veces la misma línea del requerimiento.
    UNIQUE (quotation_id, purchase_requisition_item_id)
);
CREATE INDEX idx_quotation_items_quotation_id ON quotation_items (quotation_id);
CREATE INDEX idx_quotation_items_requisition_item_id ON quotation_items (purchase_requisition_item_id);
CREATE INDEX idx_quotation_items_product_id ON quotation_items (product_id);

-- Orden de compra: lo que la empresa decide comprar y a quién (Fase 5 de
-- docs/almacen-ingreso-productos/05-roadmap.md). Un requerimiento puede
-- generar varias órdenes (adjudicación por línea). Es el EJE de la
-- trazabilidad: la factura y el ingreso apuntarán a sus líneas. Es un
-- registro de auditoría: sin aprobaciones ni estados administrativos, y el
-- origen (requerimiento/cotización) es opcional (compra directa/urgente).
CREATE TABLE purchase_orders (
    purchase_order_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    project_id INT NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE,
    -- Una orden es de UN solo proveedor.
    supplier_id INT NOT NULL REFERENCES suppliers(supplier_id) ON DELETE RESTRICT,
    -- Origen opcional. RESTRICT: no se borra de motor un documento del que
    -- viene una orden (vaciar Almacén borra las órdenes antes).
    purchase_requisition_id BIGINT REFERENCES purchase_requisitions(purchase_requisition_id) ON DELETE RESTRICT,
    quotation_id BIGINT REFERENCES quotations(quotation_id) ON DELETE RESTRICT,
    -- Número que la EMPRESA le pone a su orden (formato libre). Único por
    -- proyecto: distinto del de la cotización, que lo pone el proveedor.
    number VARCHAR(30) NOT NULL CHECK (LENGTH(TRIM(number)) > 0),
    order_date DATE NOT NULL,
    -- Moneda del documento (constancia, sin conversión); mismo criterio que quotations.currency.
    currency VARCHAR(3) NOT NULL CHECK (currency IN ('PEN', 'USD')),
    commercial_terms VARCHAR(1000) CHECK (commercial_terms IS NULL OR LENGTH(TRIM(commercial_terms)) > 0),
    -- Total tal como figura en el documento (NULL = no lo indica).
    total_amount NUMERIC(18,6) CHECK (total_amount IS NULL OR total_amount >= 0),
    file_id BIGINT REFERENCES files(file_id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by INT NOT NULL REFERENCES users(user_id),
    updated_at TIMESTAMPTZ,
    updated_by INT REFERENCES users(user_id),
    deleted_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX idx_un_purchase_orders_number_active ON purchase_orders (project_id, number) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX idx_un_purchase_orders_file_id ON purchase_orders (file_id) WHERE file_id IS NOT NULL;
CREATE INDEX idx_purchase_orders_supplier_id ON purchase_orders (supplier_id);
CREATE INDEX idx_purchase_orders_purchase_requisition_id ON purchase_orders (purchase_requisition_id);
CREATE INDEX idx_purchase_orders_quotation_id ON purchase_orders (quotation_id);

CREATE TABLE purchase_order_items (
    purchase_order_item_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    purchase_order_id BIGINT NOT NULL REFERENCES purchase_orders(purchase_order_id) ON DELETE CASCADE,
    -- Vínculos OPCIONALES a los documentos anteriores (la línea puede no tener
    -- origen). Si se indican, el servicio comprueba que la línea pertenezca a
    -- la cotización/requerimiento de la cabecera y que el producto coincida.
    -- Una misma línea de cotización puede estar en varias órdenes (pedidos
    -- escalonados): por eso no hay UNIQUE. RESTRICT: una línea citada no se
    -- borra de motor.
    quotation_item_id BIGINT REFERENCES quotation_items(quotation_item_id) ON DELETE RESTRICT,
    purchase_requisition_item_id BIGINT REFERENCES purchase_requisition_items(purchase_requisition_item_id) ON DELETE RESTRICT,
    product_id BIGINT NOT NULL REFERENCES products(product_id) ON DELETE RESTRICT,
    -- SNAPSHOT: la orden guarda lo suyo (texto, cantidad y precios); no cambia
    -- si después se corrige la cotización o se renombra el producto.
    description VARCHAR(300) NOT NULL CHECK (LENGTH(TRIM(description)) > 0),
    quantity_ordered NUMERIC(18,6) NOT NULL CHECK (quantity_ordered > 0),
    -- Mismo esquema de montos que quotation_items: line_total obligatorio,
    -- lo demás solo si el documento lo muestra (NULL = no figura).
    unit_price NUMERIC(18,6) CHECK (unit_price IS NULL OR unit_price >= 0),
    discount_amount NUMERIC(18,6) CHECK (discount_amount IS NULL OR discount_amount >= 0),
    tax_amount NUMERIC(18,6) CHECK (tax_amount IS NULL OR tax_amount >= 0),
    line_total NUMERIC(18,6) NOT NULL CHECK (line_total >= 0),
    notes VARCHAR(500) CHECK (notes IS NULL OR LENGTH(TRIM(notes)) > 0)
);
CREATE INDEX idx_purchase_order_items_order_id ON purchase_order_items (purchase_order_id);
CREATE INDEX idx_purchase_order_items_quotation_item_id ON purchase_order_items (quotation_item_id);
CREATE INDEX idx_purchase_order_items_requisition_item_id ON purchase_order_items (purchase_requisition_item_id);
CREATE INDEX idx_purchase_order_items_product_id ON purchase_order_items (product_id);

-- Factura: el documento de cobro del proveedor (Fase 6 de
-- docs/almacen-ingreso-productos/05-roadmap.md). Distinta de la guía de remisión
-- (goods_receipts): no se asume relación 1:1 entre ellas; se relacionan por la
-- línea de la orden de compra. Registro de auditoría: no paga ni concilia. El
-- origen (orden de compra) es opcional (factura que llega directa); si existe,
-- cada línea cita la línea de esa orden (las mismas líneas hasta el almacén).
CREATE TABLE invoices (
    invoice_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    project_id INT NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE,
    supplier_id INT NOT NULL REFERENCES suppliers(supplier_id) ON DELETE RESTRICT,
    -- Orden de origen opcional. RESTRICT: no se borra de motor una orden con
    -- facturas (vaciar Almacén borra las facturas antes).
    purchase_order_id BIGINT REFERENCES purchase_orders(purchase_order_id) ON DELETE RESTRICT,
    -- Serie y número SEPARADOS como vienen en el documento (F001-00000123).
    -- Formato REAL (SUNAT, verificado): la factura electrónica lleva una serie
    -- alfanumérica de 4 caracteres que empieza con F y un correlativo de 1 a 8
    -- dígitos. Por si circulan comprobantes impresos o de otra serie, se acepta
    -- de 1 a 4 alfanuméricos. Se guarda SIEMPRE en mayúsculas (la aplicación lo
    -- normaliza y el CHECK lo exige): así la unicidad de abajo no se burla con
    -- "f001" vs "F001".
    series VARCHAR(4) NOT NULL CHECK (series ~ '^[A-Z0-9]{1,4}$'),
    number VARCHAR(8) NOT NULL CHECK (number ~ '^\d{1,8}$'),
    -- Fecha de emisión que dice la factura.
    invoice_date DATE NOT NULL,
    -- Moneda del documento (constancia, sin conversión); mismo criterio que quotations.currency.
    currency VARCHAR(3) NOT NULL CHECK (currency IN ('PEN', 'USD')),
    -- Montos tal como figuran en el documento (NULL = no figura); no se
    -- recalculan ni se validan entre sí.
    subtotal_amount NUMERIC(18,6) CHECK (subtotal_amount IS NULL OR subtotal_amount >= 0),
    tax_amount NUMERIC(18,6) CHECK (tax_amount IS NULL OR tax_amount >= 0),
    total_amount NUMERIC(18,6) CHECK (total_amount IS NULL OR total_amount >= 0),
    file_id BIGINT REFERENCES files(file_id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by INT NOT NULL REFERENCES users(user_id),
    updated_at TIMESTAMPTZ,
    updated_by INT REFERENCES users(user_id),
    deleted_at TIMESTAMPTZ
);
-- La misma factura (proveedor + serie + número) no se registra dos veces.
CREATE UNIQUE INDEX idx_un_invoices_number_active ON invoices (project_id, supplier_id, series, number) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX idx_un_invoices_file_id ON invoices (file_id) WHERE file_id IS NOT NULL;
CREATE INDEX idx_invoices_supplier_id ON invoices (supplier_id);
CREATE INDEX idx_invoices_purchase_order_id ON invoices (purchase_order_id);

CREATE TABLE invoice_items (
    invoice_item_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    invoice_id BIGINT NOT NULL REFERENCES invoices(invoice_id) ON DELETE CASCADE,
    -- Línea de la orden que se factura (NULL solo si la factura no tiene orden).
    -- Puede haber varias facturas por línea de orden (facturación parcial):
    -- por eso no hay UNIQUE. RESTRICT: una línea citada no se borra de motor.
    purchase_order_item_id BIGINT REFERENCES purchase_order_items(purchase_order_item_id) ON DELETE RESTRICT,
    product_id BIGINT NOT NULL REFERENCES products(product_id) ON DELETE RESTRICT,
    -- SNAPSHOT: texto, cantidad y montos tal como dice la factura.
    description VARCHAR(300) NOT NULL CHECK (LENGTH(TRIM(description)) > 0),
    quantity_invoiced NUMERIC(18,6) NOT NULL CHECK (quantity_invoiced > 0),
    unit_price NUMERIC(18,6) CHECK (unit_price IS NULL OR unit_price >= 0),
    discount_amount NUMERIC(18,6) CHECK (discount_amount IS NULL OR discount_amount >= 0),
    tax_amount NUMERIC(18,6) CHECK (tax_amount IS NULL OR tax_amount >= 0),
    line_total NUMERIC(18,6) NOT NULL CHECK (line_total >= 0),
    notes VARCHAR(500) CHECK (notes IS NULL OR LENGTH(TRIM(notes)) > 0)
);
CREATE INDEX idx_invoice_items_invoice_id ON invoice_items (invoice_id);
CREATE INDEX idx_invoice_items_purchase_order_item_id ON invoice_items (purchase_order_item_id);
CREATE INDEX idx_invoice_items_product_id ON invoice_items (product_id);

-- Registro de movimiento INMUTABLE en lo físico: no se da de baja (no tiene
-- deleted_at) ni se editan cantidades, productos, casillas ni la fecha de
-- recepción — un error de esos datos se corrige con un movimiento nuevo (Fase 10),
-- nunca reescribiendo este. Sí se corrigen, con auditoría (updated_at/by), los
-- datos administrativos (serie, número y fecha de la guía), el vínculo con la
-- orden de compra y el archivo. Guía y recepción son UNA sola entidad (la
-- cabecera guarda los datos de la guía; cada línea guarda lo recibido).
CREATE TABLE goods_receipts (
    goods_receipt_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    project_id INT NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE,
    -- Solo el id: el RUC y la razón social viven en `suppliers`.
    -- RESTRICT: no se puede borrar de motor un proveedor con ingresos.
    supplier_id INT NOT NULL REFERENCES suppliers(supplier_id) ON DELETE RESTRICT,
    -- Tipo de entrada. 'rapida' = sin documentos previos (compra urgente, entrada
    -- directa): los pasos anteriores simplemente no existen para ese ingreso.
    -- 'normal' = sigue el proceso; su orden de compra puede estar todavía
    -- PENDIENTE de vincular ("falta registrar la orden" no es "no hay orden").
    -- Valores en español a propósito (dato que se muestra, como inventory_movements.type).
    entry_type VARCHAR(10) NOT NULL CHECK (entry_type IN ('normal', 'rapida')),
    -- Orden de compra de origen, opcional. RESTRICT: una orden con ingresos no se
    -- borra de motor. Una entrada rápida no cita orden.
    purchase_order_id BIGINT REFERENCES purchase_orders(purchase_order_id) ON DELETE RESTRICT,
    CONSTRAINT chk_goods_receipts_rapid_without_order CHECK (entry_type = 'normal' OR purchase_order_id IS NULL),
    -- "Guía de remisión" — el documento de despacho real, con su serie y
    -- su número SEPARADOS como vienen en el documento ("T001-00000123"
    -- es solo la forma de escribirlos juntos, con un guion). Formato REAL
    -- (SUNAT, verificado): la serie tiene 4 caracteres alfanuméricos
    -- (guía electrónica: 'T###' del remitente, 'V###' del transportista,
    -- 'EG##' emitida desde el portal SUNAT) y el correlativo va de 1 a 8
    -- dígitos. De la guía IMPRESA no se pudo confirmar el largo exacto de
    -- la serie: se acepta de 1 a 4 alfanuméricos, sin guiones ni espacios
    -- (la aplicación la normaliza a mayúsculas y el CHECK lo exige: así la
    -- unicidad de más abajo no se burla con "t001" vs "T001"). Lo que sí no se
    -- acepta es texto libre: un valor como "vvv" o "GR-23144141" no es una guía.
    delivery_note_series VARCHAR(4) NOT NULL CHECK (delivery_note_series ~ '^[A-Z0-9]{1,4}$'),
    delivery_note_number VARCHAR(8) NOT NULL CHECK (delivery_note_number ~ '^\d{1,8}$'),
    -- Fecha de emisión que dice la guía.
    delivery_note_date DATE NOT NULL,
    -- Fecha en que el material llegó de verdad (recepción física) —
    -- distinta de la fecha de la guía y de created_at (cuándo se
    -- registró en el sistema, puede no ser el mismo día).
    received_date DATE NOT NULL DEFAULT CURRENT_DATE,
    -- Escaneo/foto de la guía firmada, en `files` (módulo almacen). NULL =
    -- archivo pendiente. RESTRICT + índice único: un archivo por documento.
    file_id BIGINT REFERENCES files(file_id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by INT NOT NULL REFERENCES users(user_id),
    -- Auditoría de las correcciones administrativas permitidas.
    updated_at TIMESTAMPTZ,
    updated_by INT REFERENCES users(user_id),
    -- ANULADO (Fase 10): un ingreso registrado por error se anula con un ajuste que
    -- revierte su stock (inventory_adjustments); aquí solo queda la marca
    -- administrativa. Las cantidades originales NO se tocan. Un ingreso anulado ya
    -- no cuenta para la unicidad de la guía ni para los candados de la orden.
    voided_at TIMESTAMPTZ,
    voided_by INT REFERENCES users(user_id)
);
CREATE INDEX idx_goods_receipts_project_id ON goods_receipts (project_id);
-- La misma guía (proveedor + serie + número) no se registra dos veces: sumaría
-- el stock dos veces. Los ingresos no se dan de baja, pero SÍ se anulan: una guía
-- anulada se puede volver a registrar bien (por eso el índice excluye anulados).
CREATE UNIQUE INDEX idx_un_goods_receipts_delivery_note
    ON goods_receipts (project_id, supplier_id, delivery_note_series, delivery_note_number)
    WHERE voided_at IS NULL;
CREATE UNIQUE INDEX idx_un_goods_receipts_file_id ON goods_receipts (file_id) WHERE file_id IS NOT NULL;
CREATE INDEX idx_goods_receipts_purchase_order_id ON goods_receipts (purchase_order_id);
-- "¿Este proveedor ya tiene documentos?" (RUC bloqueado, baja bloqueada) y
-- el conteo por proveedor filtran por esto.
CREATE INDEX idx_goods_receipts_supplier_id ON goods_receipts (supplier_id);

CREATE TABLE goods_receipt_items (
    goods_receipt_item_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    -- Compositiva: un ítem no existe sin su goods receipt.
    goods_receipt_id BIGINT NOT NULL REFERENCES goods_receipts(goods_receipt_id) ON DELETE CASCADE,
    -- Línea de la orden de compra que se recibe (NULL solo si el ingreso no
    -- tiene orden: entrada rápida o normal aún pendiente). Varias entregas
    -- pueden citar la misma línea (recepción parcial): sin UNIQUE. RESTRICT:
    -- una línea citada no se borra de motor.
    purchase_order_item_id BIGINT REFERENCES purchase_order_items(purchase_order_item_id) ON DELETE RESTRICT,
    -- RESTRICT: no se puede borrar de motor un producto con historial
    -- de ingresos.
    product_id BIGINT NOT NULL REFERENCES products(product_id) ON DELETE RESTRICT,
    -- Descripción de la línea tal como la muestra la guía (la del cliente: "Descripción de la
    -- Compra"). Si no se envía, se toma la de la línea de orden citada o el nombre del producto.
    description VARCHAR(300) NOT NULL CHECK (LENGTH(TRIM(description)) > 0),
    -- Lo que se RECIBIÓ físicamente (es lo que suma al stock). Se repartió
    -- entre ubicaciones en goods_receipt_item_locations.
    total_quantity NUMERIC(18,6) NOT NULL CHECK (total_quantity > 0),
    -- Lo que decía la guía, cuando se quiere registrar: puede diferir de
    -- lo recibido (faltantes, mermas, roturas). NULL = no se registró.
    -- Son dos conceptos distintos: nunca se mezclan en una sola columna.
    quantity_per_delivery_note NUMERIC(18,6)
        CHECK (quantity_per_delivery_note IS NULL OR quantity_per_delivery_note > 0)
);
CREATE INDEX idx_goods_receipt_items_receipt_id ON goods_receipt_items (goods_receipt_id);
CREATE INDEX idx_goods_receipt_items_purchase_order_item_id ON goods_receipt_items (purchase_order_item_id);
CREATE INDEX idx_goods_receipt_items_product_id ON goods_receipt_items (product_id);

-- Reparto entre varias ubicaciones. SUM(quantity) agrupado por
-- goods_receipt_item_id debe dar exactamente total_quantity de ese
-- ítem — cruza filas de la misma tabla, no es un CHECK de SQL puro: lo
-- valida la aplicación ANTES de confirmar el ingreso completo, en la
-- misma transacción que crea/suma bin_contents e inserta
-- inventory_movements (ver diseño 4.3).
CREATE TABLE goods_receipt_item_locations (
    goods_receipt_item_location_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    goods_receipt_item_id BIGINT NOT NULL REFERENCES goods_receipt_items(goods_receipt_item_id) ON DELETE CASCADE,
    -- RESTRICT: no se puede borrar de motor un bin que alguna vez
    -- recibió un ingreso (dejaría el historial huérfano — 5.1.2).
    bin_id BIGINT NOT NULL REFERENCES bins(bin_id) ON DELETE RESTRICT,
    quantity NUMERIC(18,6) NOT NULL CHECK (quantity > 0)
);
CREATE INDEX idx_goods_receipt_item_locations_item_id ON goods_receipt_item_locations (goods_receipt_item_id);
CREATE INDEX idx_goods_receipt_item_locations_bin_id ON goods_receipt_item_locations (bin_id);

-- Simétrico a `goods_receipts`, con los campos REALES del documento
-- físico (Vale de Salida) — NO un "motivo" de texto libre genérico.
-- Trae a qué sector/nivel/bloque de la obra va el material, y quién lo
-- retira por nombre+DNI directo (texto libre, NO un `usuario` del
-- sistema: quien retira en obra no siempre tiene login acá — distinto
-- de created_by, que es quien lo REGISTRÓ en el sistema).
CREATE TABLE goods_issues (
    goods_issue_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    project_id INT NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE,
    -- Número del vale ("VS-01"): lo escribe el usuario, formato libre de la empresa. Único por
    -- proyecto entre los vales NO anulados (el de un vale anulado se puede reutilizar).
    number VARCHAR(30) NOT NULL CHECK (LENGTH(TRIM(number)) > 0),
    destination_sector VARCHAR(100) NOT NULL CHECK (LENGTH(TRIM(destination_sector)) > 0),
    destination_level VARCHAR(100) NOT NULL CHECK (LENGTH(TRIM(destination_level)) > 0),
    destination_block VARCHAR(100) NOT NULL CHECK (LENGTH(TRIM(destination_block)) > 0),
    recipient_name VARCHAR(200) NOT NULL CHECK (LENGTH(TRIM(recipient_name)) > 0),
    -- DNI = "Documento Nacional de Identidad" peruano (lo asigna
    -- RENIEC) — mismo criterio que supplier_ruc arriba, jerga de
    -- dominio intraducible. Formato real: SIEMPRE 8 dígitos numéricos
    -- exactos (con ceros a la izquierda si hace falta — es un
    -- identificador, no un número, por eso VARCHAR y no INT). Mismo
    -- error que tenía supplier_ruc: `VARCHAR(20)` sin CHECK dejaba
    -- pasar cualquier largo/contenido — corregido.
    recipient_dni VARCHAR(8) NOT NULL CHECK (recipient_dni ~ '^\d{8}$'),
    issue_date DATE NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by INT NOT NULL REFERENCES users(user_id),
    -- ANULADO (Fase 10): el material vuelve al stock con un ajuste; aquí solo la marca.
    voided_at TIMESTAMPTZ,
    voided_by INT REFERENCES users(user_id)
);
CREATE INDEX idx_goods_issues_project_id ON goods_issues (project_id);
CREATE UNIQUE INDEX uq_goods_issues_number ON goods_issues (project_id, number) WHERE voided_at IS NULL;

CREATE TABLE goods_issue_items (
    goods_issue_item_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    goods_issue_id BIGINT NOT NULL REFERENCES goods_issues(goods_issue_id) ON DELETE CASCADE,
    product_id BIGINT NOT NULL REFERENCES products(product_id) ON DELETE RESTRICT,
    total_quantity NUMERIC(18,6) NOT NULL CHECK (total_quantity > 0)
);
CREATE INDEX idx_goods_issue_items_issue_id ON goods_issue_items (goods_issue_id);
CREATE INDEX idx_goods_issue_items_product_id ON goods_issue_items (product_id);

-- Mismas columnas que goods_receipt_item_locations, invertido:
-- `quantity` se RESTA de bin_contents al confirmar (constraint real ya
-- vive en bin_contents.quantity CHECK (quantity >= 0) — una salida que
-- dejaría negativo se rechaza ahí).
CREATE TABLE goods_issue_item_locations (
    goods_issue_item_location_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    goods_issue_item_id BIGINT NOT NULL REFERENCES goods_issue_items(goods_issue_item_id) ON DELETE CASCADE,
    bin_id BIGINT NOT NULL REFERENCES bins(bin_id) ON DELETE RESTRICT,
    quantity NUMERIC(18,6) NOT NULL CHECK (quantity > 0)
);
CREATE INDEX idx_goods_issue_item_locations_item_id ON goods_issue_item_locations (goods_issue_item_id);
CREATE INDEX idx_goods_issue_item_locations_bin_id ON goods_issue_item_locations (bin_id);

-- AJUSTE de inventario (Fase 10 de docs/almacen-ingreso-productos/05-roadmap.md): corrige
-- las cantidades de un ingreso o de un vale YA registrados SIN reescribirlos: el original
-- queda tal cual y el ajuste es un documento nuevo, con su motivo, que genera movimientos
-- de stock normales (inventory_movements con reference_document_type = 'inventory_adjustment').
-- No tiene baja ni edición: un ajuste equivocado se corrige con otro ajuste.
CREATE TABLE inventory_adjustments (
    inventory_adjustment_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    project_id INT NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE,
    -- Valores en español a propósito (dato que se muestra): 'correccion' = corrige
    -- cantidades por línea y casilla; 'anulacion' = revierte todo el documento.
    kind VARCHAR(10) NOT NULL CHECK (kind IN ('correccion', 'anulacion')),
    -- Documento corregido: uno solo (ingreso o vale). RESTRICT: un documento con
    -- ajustes no se borra de motor (vaciar Almacén los borra antes).
    reference_document_type VARCHAR(20) NOT NULL CHECK (reference_document_type IN ('goods_receipt', 'goods_issue')),
    goods_receipt_id BIGINT REFERENCES goods_receipts(goods_receipt_id) ON DELETE RESTRICT,
    goods_issue_id BIGINT REFERENCES goods_issues(goods_issue_id) ON DELETE RESTRICT,
    CONSTRAINT chk_inventory_adjustments_one_reference CHECK (
        (reference_document_type = 'goods_receipt' AND goods_receipt_id IS NOT NULL AND goods_issue_id IS NULL)
        OR (reference_document_type = 'goods_issue' AND goods_issue_id IS NOT NULL AND goods_receipt_id IS NULL)
    ),
    -- Motivo obligatorio: sin él, un ajuste es un cambio de stock sin explicación.
    reason VARCHAR(500) NOT NULL CHECK (LENGTH(TRIM(reason)) > 0),
    -- Fecha de la corrección (por defecto hoy): es la fecha de sus movimientos de Kardex.
    adjustment_date DATE NOT NULL DEFAULT CURRENT_DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by INT NOT NULL REFERENCES users(user_id)
);
CREATE INDEX idx_inventory_adjustments_project_id ON inventory_adjustments (project_id);
CREATE INDEX idx_inventory_adjustments_goods_receipt_id ON inventory_adjustments (goods_receipt_id);
CREATE INDEX idx_inventory_adjustments_goods_issue_id ON inventory_adjustments (goods_issue_id);

CREATE TABLE inventory_adjustment_items (
    inventory_adjustment_item_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    inventory_adjustment_id BIGINT NOT NULL REFERENCES inventory_adjustments(inventory_adjustment_id) ON DELETE CASCADE,
    -- Línea corregida (una sola: la del tipo de documento del ajuste).
    goods_receipt_item_id BIGINT REFERENCES goods_receipt_items(goods_receipt_item_id) ON DELETE RESTRICT,
    goods_issue_item_id BIGINT REFERENCES goods_issue_items(goods_issue_item_id) ON DELETE RESTRICT,
    CONSTRAINT chk_inventory_adjustment_items_one_line CHECK (
        (goods_receipt_item_id IS NOT NULL AND goods_issue_item_id IS NULL)
        OR (goods_receipt_item_id IS NULL AND goods_issue_item_id IS NOT NULL)
    ),
    -- Producto de la línea corregida (el de la línea: no se elige aparte).
    product_id BIGINT NOT NULL REFERENCES products(product_id) ON DELETE RESTRICT,
    bin_id BIGINT NOT NULL REFERENCES bins(bin_id) ON DELETE RESTRICT,
    -- Cambio de la cantidad DEL DOCUMENTO en esa casilla (mismo sentido que su cantidad):
    -- + más recibido / más retirado, - menos. El efecto en el stock lo decide el tipo de
    -- documento (en un vale, retirar de más BAJA el stock). Nunca 0.
    quantity_delta NUMERIC(18,6) NOT NULL CHECK (quantity_delta <> 0)
);
CREATE INDEX idx_inventory_adjustment_items_adjustment_id ON inventory_adjustment_items (inventory_adjustment_id);
CREATE INDEX idx_inventory_adjustment_items_receipt_item_id ON inventory_adjustment_items (goods_receipt_item_id);
CREATE INDEX idx_inventory_adjustment_items_issue_item_id ON inventory_adjustment_items (goods_issue_item_id);
CREATE INDEX idx_inventory_adjustment_items_bin_id ON inventory_adjustment_items (bin_id);

-- Historial inmutable de movimientos — snapshot del saldo resultante
-- en el momento (no se recalcula después leyendo hacia atrás).
-- reference_document_id NO lleva FK real de motor: según
-- reference_document_type apunta a `goods_receipts` O a
-- `goods_issues`, y Postgres no tiene una FK condicional/polimórfica —
-- mismo criterio ya usado en products.base_product_code (a propósito
-- no un FK real, para no forzar una tabla intermedia solo para esto).
-- La aplicación arma esta fila siempre dentro de la misma transacción
-- que el movimiento real, nunca por separado.
CREATE TABLE inventory_movements (
    inventory_movement_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    product_id BIGINT NOT NULL REFERENCES products(product_id) ON DELETE RESTRICT,
    -- Valores en español a propósito (dato real que se muestra en un
    -- reporte de Kardex, mismo criterio que warehouses.direction).
    type VARCHAR(10) NOT NULL CHECK (type IN ('entrada', 'salida')),
    quantity NUMERIC(18,6) NOT NULL CHECK (quantity > 0),
    bin_id BIGINT NOT NULL REFERENCES bins(bin_id) ON DELETE RESTRICT,
    -- Mismo invariante que bin_contents.quantity (>= 0, nunca
    -- negativo) — es el snapshot de ESE saldo justo después del
    -- movimiento, tiene que respetar la misma regla que la columna que
    -- retrata.
    resulting_balance NUMERIC(18,6) NOT NULL CHECK (resulting_balance >= 0),
    -- A diferencia de `type` de arriba (dato real, en español), esto
    -- es un discriminador TÉCNICO de a qué tabla apunta
    -- reference_document_id — en inglés, matcheando el nombre real de
    -- esas tablas (nunca se muestra tal cual a un usuario).
    reference_document_type VARCHAR(20) NOT NULL CHECK (reference_document_type IN ('goods_receipt', 'goods_issue', 'inventory_adjustment')),
    reference_document_id BIGINT NOT NULL,
    -- Fecha REAL del movimiento: la del documento que lo origina
    -- (received_date del ingreso, issue_date del vale), sin hora. Es la que
    -- muestra y filtra el Kardex. `created_at` es solo cuándo se registró en
    -- el sistema (puede ser otro día): no se usa para filtrar por fecha.
    movement_date DATE NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by INT NOT NULL REFERENCES users(user_id)
);
-- Kardex filtrable por producto/fecha (Fase 4) — la consulta central
-- de este historial.
CREATE INDEX idx_inventory_movements_product_id ON inventory_movements (product_id, movement_date);
CREATE INDEX idx_inventory_movements_bin_id ON inventory_movements (bin_id);
