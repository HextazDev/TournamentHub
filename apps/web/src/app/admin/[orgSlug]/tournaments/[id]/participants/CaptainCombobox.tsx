"use client";

import { useEffect, useRef, useState } from "react";
import { Search } from "lucide-react";
import { useTranslation } from "@/i18n/LanguageContext";
import type { DiscordGuildMember } from "./participantTypes";

const MAX_SUGGESTIONS = 50;

interface CaptainComboboxProps {
  members: readonly DiscordGuildMember[];
  /** Identifiant Discord du capitaine choisi (`null` = équipe sans compte Discord). */
  captainId: string | null;
  onChange: (captainId: string | null) => void;
}

/** Recherche d'un membre du serveur Discord à désigner comme capitaine (optionnel). */
export function CaptainCombobox({ members, captainId, onChange }: CaptainComboboxProps) {
  const { t } = useTranslation();
  const [searchTerm, setSearchTerm] = useState("");
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && event.target instanceof Node && !containerRef.current.contains(event.target)) {
        setIsOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Capitaine déjà enregistré mais liste des membres pas encore chargée : on affiche son identifiant.
  const captainLabel = captainId
    ? (members.find((m) => m.id === captainId)?.displayName ?? t("adminParticipants.loadingCaptain", { id: captainId }))
    : null;

  const query = searchTerm.toLowerCase();
  const suggestions = members
    .filter((m) => m.displayName?.toLowerCase().includes(query) || m.username?.toLowerCase().includes(query))
    .slice(0, MAX_SUGGESTIONS);

  return (
    <div className="space-y-2">
      <div className="flex justify-between items-center">
        <label className="text-sm font-semibold text-slate-400">{t("adminParticipants.captainDiscordOptional")}</label>
        {captainId && (
          <button
            type="button"
            onClick={() => {
              onChange(null);
              setSearchTerm("");
            }}
            className="text-xs text-slate-400 hover:text-red-400 transition-colors"
          >
            {t("adminParticipants.clearCaptain")}
          </button>
        )}
      </div>
      <div className="relative" ref={containerRef}>
        <div className="relative">
          <Search className="w-5 h-5 absolute left-3 top-3.5 text-slate-400" />
          <input
            type="text"
            placeholder={t("adminParticipants.searchCaptainPlaceholderOptional")}
            className="w-full bg-slate-900 border border-slate-700 rounded-lg pl-10 pr-4 py-3 text-white focus:outline-none focus:border-blue-500"
            value={captainLabel ?? searchTerm}
            onChange={(e) => {
              setSearchTerm(e.target.value);
              onChange(null);
              setIsOpen(true);
            }}
            onFocus={() => setIsOpen(true)}
          />
        </div>

        {isOpen && !captainId && (
          <div className="absolute top-14 left-0 w-full bg-slate-800 border border-slate-700 rounded-lg mt-1 max-h-60 overflow-y-auto z-50 shadow-xl overscroll-auto custom-scrollbar">
            {members.length === 0 ? (
              <div className="p-3 text-sm text-slate-400 text-center">{t("adminParticipants.loadingMembers")}</div>
            ) : suggestions.length === 0 ? (
              <div className="p-3 text-sm text-slate-400 text-center">{t("adminParticipants.noMembersFound")}</div>
            ) : (
              suggestions.map((member) => (
                <div
                  key={member.id}
                  className="px-4 py-3 hover:bg-slate-700 cursor-pointer flex flex-col transition-colors border-b border-slate-700/50 last:border-0"
                  onClick={(e) => {
                    e.stopPropagation();
                    onChange(member.id);
                    setSearchTerm(member.displayName);
                    setIsOpen(false);
                  }}
                >
                  <span className="text-white font-medium">{member.displayName}</span>
                  <span className="text-xs text-slate-400">@{member.username}</span>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}
