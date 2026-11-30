import { Construction } from 'lucide-react';
import { EmptyState } from '@/components/ui/feedback';
import { Card } from '@/components/ui/Card';
import { PageHeader } from './PageHeader';

/**
 * Stand-in page for a feature that has not been built yet. The route, navigation entry and
 * permission guard already exist; the owning engineer replaces the feature's `index.tsx`
 * (see README → "Adding a feature page").
 */
export function FeaturePlaceholder({ title, description }: { title: string; description?: string }) {
  return (
    <>
      <PageHeader title={title} description={description} />
      <Card>
        <EmptyState
          icon={<Construction />}
          title={`${title} is under construction`}
          description="This section is part of an upcoming release. Nothing is wrong with your account or permissions — the screen simply has not been built yet."
        />
      </Card>
    </>
  );
}
