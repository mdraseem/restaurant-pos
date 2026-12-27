import { ServiceUnavailableException } from '@nestjs/common';
import { resolveTaxLabel, type TaxRegime } from '@nodedr-restaurant/types';
import {
  resolveNewOrderFinancialContext,
  type ActiveFinancialProfileInput,
  type LegacyBranchFinancialContextInput,
} from '../../common/financial/financial-context';

export function resolvePublicFinancialMetadata({
  activeProfile,
  legacyBranch,
}: {
  activeProfile: ActiveFinancialProfileInput | null | undefined;
  legacyBranch: LegacyBranchFinancialContextInput & {
    taxLabel?: string | null;
  };
}) {
  const resolution = resolveNewOrderFinancialContext({
    activeProfile,
    legacyBranch,
  });
  if (resolution.status === 'INVALID') {
    throw new ServiceUnavailableException(
      'Public menu financial configuration is unavailable',
    );
  }

  const { context } = resolution;
  return {
    currency: context.currency,
    locale: context.locale,
    timezone: context.timezone,
    country: context.country,
    taxRegime: context.taxRegime,
    taxMode: context.taxMode,
    taxLabel:
      context.taxRegime === 'AU_GST'
        ? 'GST'
        : resolveTaxLabel(
            context.taxRegime as TaxRegime,
            resolution.source === 'LEGACY_BRANCH'
              ? legacyBranch.taxLabel
              : null,
            context.country,
          ),
  };
}
