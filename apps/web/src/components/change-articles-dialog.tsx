import type { CorpusSourceOverviewDto } from '@app/regulations/contracts';
import { useMutation } from '@tanstack/react-query';
import { type SubmitEvent, useState } from 'react';
import { requestIngestion } from '@/api/regulations';
import { useAttemptKey } from '@/api/use-attempt-key';
import { FormField } from '@/components/form-field';
import { RegulationProblem } from '@/components/regulation-problem';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { parseArticles } from '@/lib/articles';

interface ChangeArticlesProps {
  source: CorpusSourceOverviewDto;
  disabled: boolean;
  onRequested: () => Promise<unknown>;
}

export function ChangeArticlesDialog({ source, disabled, onRequested }: ChangeArticlesProps) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" disabled={disabled}>
          Cambiar artículos
        </Button>
      </DialogTrigger>
      <DialogContent showCloseButton={false}>
        <ArticlesForm
          source={source}
          onRequested={onRequested}
          onClose={() => {
            setOpen(false);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

function ArticlesForm({
  source,
  onRequested,
  onClose,
}: Omit<ChangeArticlesProps, 'disabled'> & { onClose: () => void }) {
  const attempt = useAttemptKey();
  const [articles, setArticles] = useState(source.articlePrefixes.join(', '));
  const change = useMutation({
    mutationFn: (articlePrefixes: string[]) =>
      requestIngestion(source.code, attempt.keyFor(articlePrefixes), articlePrefixes),
    onSuccess: async () => {
      onClose();
      await onRequested();
    },
  });
  const onSubmit = (event: SubmitEvent) => {
    event.preventDefault();
    change.mutate(parseArticles(articles));
  };
  return (
    <form className="flex flex-col gap-4" onSubmit={onSubmit}>
      <DialogHeader>
        <DialogTitle>Cambiar los artículos de {source.title}</DialogTitle>
        <DialogDescription>
          Se crea una versión por revisar; lo vigente no cambia hasta que la apruebes. Cada artículo
          que quites dejará de citarse desde esa fecha. Una carga muy grande puede agotar la cuota
          del día: conviene agregar por capítulos.
        </DialogDescription>
      </DialogHeader>
      <FormField
        label="Artículos"
        hint="Títulos, capítulos o artículos, separados por comas: 5, 2.2.21. Vacío: la norma completa."
        optional
        value={articles}
        onChange={setArticles}
      />
      {change.isError && (
        <RegulationProblem
          error={change.error}
          invalidMessage="Escribe solo los números, separados por comas: 5, 2.2.21. Máximo 20."
        />
      )}
      <DialogFooter>
        <Button type="button" variant="ghost" disabled={change.isPending} onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" disabled={change.isPending}>
          Cargar estos artículos
        </Button>
      </DialogFooter>
    </form>
  );
}
