/** Valeurs éditables du formulaire des paramètres du serveur. */
export interface ServerSettingsValues {
  captain_role_id: string;
  to_role_id: string;
  checkin_channel_id: string;
  announcement_channel_id: string;
  registration_channel_id: string;
  language: string;
  invite_url: string;
}

export type ServerSettingsField = keyof ServerSettingsValues;

export const EMPTY_SERVER_SETTINGS: ServerSettingsValues = {
  captain_role_id: "",
  to_role_id: "",
  checkin_channel_id: "",
  announcement_channel_id: "",
  registration_channel_id: "",
  language: "fr",
  invite_url: "",
};
