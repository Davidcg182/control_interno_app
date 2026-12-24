import type { IngestionFailureDto } from '@app/regulations/contracts';
import { ApiProblem } from '@/api/client';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';

const messages: Record<string, string> = {
  validation_failed: 'Revisa los datos: el código, el tipo y el enlace deben coincidir.',
  source_already_registered: 'Esa norma ya está registrada.',
  source_host_not_allowed:
    'El enlace no está entre los sitios oficiales permitidos. Usa el de la Cancillería, el Senado o Función Pública.',
  unknown_compiles_into: 'Registra primero el decreto que la compila.',
  not_a_pdf: 'El archivo no es un PDF.',
  unsupported_file_extension: 'Elige un archivo .pdf.',
  payload_too_large: 'El PDF supera los 20 MB.',
  unsupported_media_type: 'El archivo no es un PDF.',
  ingestion_in_progress: 'Esta norma ya se está cargando. Espera a que termine.',
  already_approved: 'Esta versión ya está aprobada.',
  version_dismissed: 'Esta versión ya se descartó.',
  effective_from_not_after_current:
    'La fecha debe ser posterior a la última aprobación o retiro de esta norma.',
  nothing_to_retire: 'Esta norma no tiene una versión aprobada que retirar.',
  already_retired: 'Esta norma ya está retirada.',
  retired_from_not_after_current:
    'La fecha debe ser posterior a la última aprobación de esta norma.',
  not_retired: 'Esta norma no está retirada.',
  request_closed: 'Esta solicitud ya se cerró.',
  regulation_not_in_force: 'Esa norma ya no está vigente. Recarga la página.',
  rate_limited: 'Demasiadas solicitudes seguidas. Espera un minuto.',
};

const notReadable = 'La página cambió de formato y no se pudo leer. Avisa al equipo técnico.';
const unreachable = 'No se pudo abrir el enlace oficial. Revisa que siga funcionando.';
const notTheNorm = 'El enlace no lleva a la página de la norma. Revísalo.';

const failures: Record<IngestionFailureDto, string> = {
  fetch_not_https: notTheNorm,
  fetch_host_not_allowed: notTheNorm,
  fetch_redirect_not_allowed: notTheNorm,
  fetch_http_status: unreachable,
  fetch_not_html: notTheNorm,
  fetch_too_large: 'La página es demasiado grande. Avisa al equipo técnico.',
  fetch_timeout: 'El sitio oficial no respondió a tiempo. Intenta más tarde.',
  fetch_network: unreachable,
  parse_markers_not_found: notReadable,
  parse_unknown_entity: notReadable,
  parse_no_articles: notReadable,
  read_not_a_pdf: 'El archivo no es un PDF.',
  read_too_large: 'El PDF es demasiado grande.',
  read_encrypted: 'El PDF tiene contraseña. Sube uno sin protección.',
  read_too_many_pages: 'El PDF tiene demasiadas páginas.',
  read_no_text: 'El PDF no tiene texto: parece escaneado. Sube el original.',
  read_busy: 'El sistema está leyendo otro archivo. Intenta de nuevo en un minuto.',
  read_timeout: 'Leer el PDF tomó demasiado tiempo. Intenta de nuevo.',
  read_unreadable: 'El PDF está dañado y no se pudo leer.',
  no_articles_in_scope: 'La norma no tiene ninguno de los artículos que se debían cargar.',
  no_sections: 'La guía no tiene títulos que permitan dividirla en secciones.',
  embedding_unavailable:
    'El servicio de IA que indexa el texto no respondió. Intenta en unos minutos.',
  embedding_quota_exhausted: 'Se agotó el cupo diario del servicio de IA. Se renueva a las 3 a. m.',
  time_limit_exceeded: 'La carga superó los 10 minutos y se detuvo. Intenta de nuevo.',
  interrupted: 'La carga se interrumpió porque el sistema se reinició. Intenta de nuevo.',
  unexpected: 'La carga falló por un error inesperado. Si se repite, avisa al equipo técnico.',
};

export const ingestionFailureText = (
  failure: IngestionFailureDto | undefined,
  missingArticles: readonly string[] = [],
): string =>
  missingArticles.length > 0
    ? `La norma no tiene estos artículos: ${missingArticles.join(', ')}. No se cargó nada.`
    : failures[failure ?? 'unexpected'];

export function RegulationsLoadProblem({ title, error }: { title: string; error: Error }) {
  const correlationId = error instanceof ApiProblem ? error.correlationId : null;
  return (
    <Alert variant="destructive">
      <AlertTitle>{title}</AlertTitle>
      {correlationId && <AlertDescription>Código para soporte: {correlationId}</AlertDescription>}
    </Alert>
  );
}

export function RegulationProblem({
  error,
  invalidMessage = messages['validation_failed'],
}: {
  error: Error;
  // What to check when the API refuses the data of this form.
  invalidMessage?: string | undefined;
}) {
  const code = error instanceof ApiProblem ? error.code : '';
  const known = code === 'validation_failed' ? invalidMessage : messages[code];
  return (
    <Alert variant="destructive">
      <AlertDescription>
        {known ?? 'No se pudo completar la acción. Intenta de nuevo.'}
      </AlertDescription>
    </Alert>
  );
}
