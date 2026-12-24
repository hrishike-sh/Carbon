module.exports = {
  name: 'ping',
  async execute(msg) {
    const seconds = Math.floor(msg.client.uptime / 1000);
    const days = Math.floor(seconds / 86400);
    const hours = Math.floor(seconds / 3600) % 24;
    const minutes = Math.floor(seconds / 60) % 60;
    return msg.reply(`Pong! ${msg.client.ws.ping}ms · Uptime: ${days}d ${hours}h ${minutes}m ${seconds % 60}s`);
  }
};
