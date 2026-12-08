import { Container } from '../components/ui/primitives.jsx';

export function PageHeader({ title, lead }) {
  return (
    <div className="border-b border-line bg-surface">
      <Container className="py-12">
        <h1 className="font-display text-3xl font-semibold tracking-tight">{title}</h1>
        {lead && <p className="mt-2 max-w-2xl text-muted">{lead}</p>}
      </Container>
    </div>
  );
}

export function EmptyState({ icon: Icon, title, children, action }) {
  return (
    <div className="rounded-2xl border border-dashed border-line bg-surface px-6 py-16 text-center">
      {Icon && (
        <span className="mx-auto grid h-12 w-12 place-items-center rounded-xl bg-brand-50 text-brand">
          <Icon size={24} />
        </span>
      )}
      <h2 className="mt-4 font-display text-lg font-semibold">{title}</h2>
      <p className="mx-auto mt-1.5 max-w-md text-sm text-muted">{children}</p>
      {action && <div className="mt-6 flex justify-center">{action}</div>}
    </div>
  );
}
