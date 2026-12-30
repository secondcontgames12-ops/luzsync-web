export const DEFAULT_SERVICE_UUID = '6e400001-b5a3-f393-e0a9-e50e24dcca9e';
export const DEFAULT_RX_UUID = '6e400002-b5a3-f393-e0a9-e50e24dcca9e';

export class EspBleManager {
  constructor() {
    this.slots = new Map();
  }

  async connectSlot(slotId, serviceUuid = DEFAULT_SERVICE_UUID, rxUuid = DEFAULT_RX_UUID) {
    if (!navigator.bluetooth) {
      throw new Error('Web Bluetooth indisponível neste navegador (use Chrome/Edge em HTTPS ou localhost).');
    }

    const device = await navigator.bluetooth.requestDevice({
      acceptAllDevices: true,
      optionalServices: [serviceUuid],
    });

    const server = await device.gatt.connect();
    const service = await server.getPrimaryService(serviceUuid);
    const characteristic = await service.getCharacteristic(rxUuid);

    const entry = {
      id: slotId,
      name: device.name || `ESP32 #${slotId}`,
      device,
      characteristic,
      queue: Promise.resolve(),
    };

    device.addEventListener('gattserverdisconnected', () => {
      this.slots.delete(slotId);
    });

    this.slots.set(slotId, entry);
    return { id: slotId, name: entry.name, connected: true };
  }

  disconnectSlot(slotId) {
    const entry = this.slots.get(slotId);
    if (entry?.device?.gatt?.connected) {
      entry.device.gatt.disconnect();
    }
    this.slots.delete(slotId);
  }

  sendToSlot(slotId, payloadObj, preferFast = false) {
    const entry = this.slots.get(slotId);
    if (!entry?.characteristic) return Promise.resolve();

    const data = new TextEncoder().encode(JSON.stringify(payloadObj));

    entry.queue = entry.queue
      .then(async () => {
        const char = entry.characteristic;
        if (preferFast && typeof char.writeValueWithoutResponse === 'function') {
          await char.writeValueWithoutResponse(data);
        } else if (typeof char.writeValueWithResponse === 'function') {
          await char.writeValueWithResponse(data);
        } else {
          await char.writeValue(data);
        }
      })
      .catch(() => {});

    return entry.queue;
  }

  async broadcast(slotIds, payloadObj, preferFast = false) {
    await Promise.all(slotIds.map((id) => this.sendToSlot(id, payloadObj, preferFast)));
  }
}
