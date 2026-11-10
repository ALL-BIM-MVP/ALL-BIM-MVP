import 'dotenv/config';
import express from "express";
import { pinoHttp } from "pino-http";
import { logger } from './utils/logger.js';
import corsConfig from './utils/cors.js'
import routerAuth from './routes/auth.routes.js';
import routerRoles from './routes/roles.routes.js';
import routerUsers from './routes/users.routes.js';
import routerInvitationUser from './routes/user-invitations.routes.js';
import routerProjects from './routes/projects.routes.js';
import routerProjectInvitations from './routes/project-invitations.routes.js';
import routerProjectMembers from './routes/project-members.routes.js';
import routerFiles, { fileContentRouter } from './routes/files.routes.js';
import routerIfcMetrados, { ifcFilesRouter } from './routes/metrados/ifc-metrados.routes.js';
import routerTemplates from './routes/metrados/templates.routes.js';
import routerModules, { projectModulesRouter } from './routes/modules.routes.js';
import routerIfcSpecialties, { projectIfcDocumentsRouter } from './routes/metrados/ifc-documents.routes.js';
import routerIfcClassification from './routes/metrados/ifc-classification.routes.js';
import routerElementoConjunto from './routes/metrados/elemento-conjunto.routes.js';
import routerProduccion from './routes/produccion.routes.js';
import routerCostos from './routes/costos.routes.js';
import routerPlanos from './routes/planos.routes.js';
import { warehouseStyleRouter, model3DAssetUploadRouter, projectAlmacenRouter } from './routes/almacen/index.js';
import { errorHandler } from './middlewares/error.middleware.js';
import { recoverStaleProcessingRows } from './services/metrados/ifc-processing-runner.js';
import { ensureBootstrapAdminService } from './services/users.service.js';
import { PUBLIC_UPLOADS_DIR } from './middlewares/upload.midleware.js';
const app = express();

// Detrás de un túnel/proxy (Cloudflare Tunnel corriendo en la misma
// máquina) Express ve todas las requests como si vinieran de
// localhost — sin esto, loginRateLimiter (rate-limit.middleware.ts)
// contaría TODOS los intentos de TODOS los usuarios como si fueran
// una sola IP, bloqueando a todo el mundo junto. "1" = confiar en UN
// solo hop de proxy (cloudflared, el único entre internet y acá) para
// leer X-Forwarded-For — ni cero (rompe el rate limit) ni "true" a
// ciegas (confiaría en cualquier cantidad de hops, spoofeable).
app.set('trust proxy', 1);

// Loguea cada request (método, ruta, status, duración) en JSON
// estructurado — antes de esto no había ningún registro automático de
// tráfico, solo lo que cada endpoint decidiera loguear a mano (casi
// nada). Va primero, antes de cualquier otro middleware, para medir
// el tiempo total real de la request. auto-loguea excepciones no
// atrapadas también (nivel 'error'), aunque errorHandler más abajo
// sigue siendo el que arma la respuesta HTTP.
app.use(pinoHttp({ logger }));

app.use(corsConfig);
const standardJsonParser = express.json();
app.use((req, res, next) => {
    if (req.path.startsWith('/api/projects/') && req.path.includes('/costos/')) {
        next();
        return;
    }
    standardJsonParser(req, res, next);
});
app.use(express.urlencoded({extended: false}));

// Público a propósito, SIN requireAuth — pero OJO: monta PUBLIC_UPLOADS_DIR
// (uploads/public/), NUNCA el UPLOADS_DIR completo. uploads/public/ solo
// contiene portadas de proyecto + la imagen por defecto (ver
// project-images.models.ts) — los archivos/documentos reales de un
// proyecto viven en uploads/<projectId>/, que queda AFUERA de este mount
// y solo se sirve autenticado vía GET /api/files/:id/content. Si algún
// día esto se monta directo sobre UPLOADS_DIR por error, cualquier
// archivo de cualquier proyecto queda descargable por cualquiera que
// adivine/filtre la URL — separar la carpeta es la protección real, no
// solo confiar en que el nombre de archivo tenga un UUID.
app.use('/uploads', express.static(PUBLIC_UPLOADS_DIR));

app.use('/api/auth', routerAuth);
app.use('/api/roles', routerRoles);
app.use('/api/users', routerUsers);
app.use('/api/invitations', routerInvitationUser);
app.use('/api/projects', routerProjects);
app.use('/api/projects', routerProjectInvitations );
app.use('/api/projects', routerProjectMembers );
app.use('/api/projects', routerFiles );
app.use('/api/files', fileContentRouter );
app.use('/api/projects', routerIfcMetrados );
app.use('/api/ifc-files', ifcFilesRouter );
app.use('/api/ifc-files', routerProduccion );
app.use('/api/projects', routerCostos );
app.use('/api/projects', routerPlanos );
app.use('/api/templates', routerTemplates );
app.use('/api/modules', routerModules );
app.use('/api/projects', projectModulesRouter );
app.use('/api/ifc-specialties', routerIfcSpecialties );
app.use('/api/projects', projectIfcDocumentsRouter );
app.use('/api/projects', routerIfcClassification );
app.use('/api/projects', routerElementoConjunto );
app.use('/api/warehouse-styles', warehouseStyleRouter );
app.use('/api/model-3d-assets', model3DAssetUploadRouter );
app.use('/api/projects', projectAlmacenRouter );


app.use(errorHandler)
const PORT = Number(process.env.PORT) || 4000;

// Cualquier ifc_files en status='processing' al arrancar es huérfano
// (ningún proceso Node vivo lo está corriendo todavía) — se marca error
// antes de aceptar tráfico nuevo, así queda reintentable.
await recoverStaleProcessingRows();

// Ver el comentario completo en users.service.ts — en una instalación
// nueva (BD vacía) no hay forma de crear el primer usuario por el
// flujo normal de la app, hace falta este bootstrap puntual.
await ensureBootstrapAdminService();

app.listen(PORT, () => {
  logger.info(`Servidor corriendo en http://localhost:${PORT}`);
});
