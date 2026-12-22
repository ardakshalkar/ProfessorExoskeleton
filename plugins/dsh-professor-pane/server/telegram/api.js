/**
 * The Bot API client. It lives in `@ainar/core` since E48 (APP-7), because the
 * teachers' app talks through a bot too; the pane keeps this name for it.
 */

export { MAX_TEXT, TelegramError, botApi, pieces, plainTransport } from "@ainar/core/src/integrations/telegram-bot.ts";
