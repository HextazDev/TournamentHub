"use client";

import type { Ref, SelectHTMLAttributes } from "react";
import { AlertTriangle } from "lucide-react";

export interface DiscordOption {
  id: string;
  name: string;
}

type DiscordOptionSelectProps = Omit<SelectHTMLAttributes<HTMLSelectElement>, "children"> & {
  options: readonly DiscordOption[];
  /** Préfixe affiché devant chaque nom : `#` pour un salon, `@` pour un rôle. */
  prefix?: string;
  emptyLabel: string;
  /**
   * Valeur enregistrée. Absente de la liste (salon supprimé ou devenu invisible au bot), elle reste affichée comme
   * option désactivée, suivie d'un avertissement, pour que l'organisateur voie qu'elle ne fonctionne plus.
   */
  savedValue?: string;
  inaccessibleOptionLabel?: string;
  inaccessibleNotice?: string;
  ref?: Ref<HTMLSelectElement>;
};

/** Liste déroulante de salons ou de rôles Discord ; accepte les props de `register` de react-hook-form. */
export function DiscordOptionSelect({
  options,
  prefix = "",
  emptyLabel,
  savedValue,
  inaccessibleOptionLabel,
  inaccessibleNotice,
  ...selectProps
}: DiscordOptionSelectProps) {
  const savedIsInaccessible =
    Boolean(savedValue) && Boolean(inaccessibleOptionLabel) && !options.some((option) => option.id === savedValue);

  return (
    <>
      <select {...selectProps}>
        <option value="">{emptyLabel}</option>
        {savedIsInaccessible && (
          <option value={savedValue} disabled className="text-amber-400 bg-slate-800">
            {inaccessibleOptionLabel} (#{savedValue})
          </option>
        )}
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {prefix}
            {option.name}
          </option>
        ))}
      </select>
      {savedIsInaccessible && inaccessibleNotice && (
        <p className="text-xs text-amber-300 flex items-center gap-1.5 mt-1">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          {inaccessibleNotice}
        </p>
      )}
    </>
  );
}
