// Preload only in the send-event CLI subprocess. No Kafka client is created.
import { mock } from 'node:test';

mock.module(new URL('../../lib/kafka.js', import.meta.url), {
  namedExports: {
    kafkaConfig: () => ({ brokers: ['localhost:9092'] }),
    withAdmin: async (run) => {
      console.error('ADMIN');
      return run({ listTopics: async () => [process.argv[3]] });
    },
    connect: () => ({
      producer: () => ({
        async connect() {},
        async send({ messages }) {
          for (const message of messages) console.error('SEND', message.value.toString('hex'));
        },
        async disconnect() {},
      }),
    }),
  },
});
