const FAILURE_MESSAGES = {
  INSTAGRAM_ACCOUNT_IN_USE: 'Esta conta do Instagram já está conectada a outro espaço. Desconecte-a do outro espaço ou use outra conta.',
  INSTAGRAM_AUTH: 'A autorização foi recebida, mas o Instagram recusou o token. Reconecte a conta e confira as permissões.',
  INSTAGRAM_CODE_EXCHANGE_FAILED: 'A Meta não aceitou o código de autorização. Confira o ID, o segredo e a URI de retorno do app Meta; veja os logs do servidor para o motivo.',
  INSTAGRAM_LONG_TOKEN_EXCHANGE_FAILED: 'A autorização foi recebida, mas a Meta não gerou o token de longa duração. Consulte os logs do servidor e tente novamente.',
  INSTAGRAM_PERMISSION: 'A conta não concedeu as permissões necessárias. Reconecte e aceite as permissões de mensagens ou comentários.',
};

export function instagramOAuthNotice(status, errorCode = '') {
  if (status === 'connected') {
    return { message: 'Conta profissional do Instagram conectada.', type: 'ok' };
  }
  if (status === 'expired') {
    return { message: 'A autorização do Instagram expirou. Tente conectar novamente.', type: 'error' };
  }
  return {
    message: FAILURE_MESSAGES[errorCode] || 'Não foi possível conectar o Instagram. Confira as permissões e tente novamente.',
    type: 'error',
  };
}
