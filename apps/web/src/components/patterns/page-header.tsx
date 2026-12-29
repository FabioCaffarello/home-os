type PageHeaderProps = {
  title: string;
  description?: string;
  eyebrow?: string;
};

export function PageHeader({ title, description, eyebrow }: PageHeaderProps) {
  return (
    <header className="max-w-3xl">
      {eyebrow ? (
        <p className="text-label font-medium text-primary">{eyebrow}</p>
      ) : null}
      <h1 className="mt-2 [overflow-wrap:anywhere] text-page-title font-semibold tracking-tight">
        {title}
      </h1>
      {description ? (
        <p className="mt-3 max-w-2xl text-muted-foreground">{description}</p>
      ) : null}
    </header>
  );
}
