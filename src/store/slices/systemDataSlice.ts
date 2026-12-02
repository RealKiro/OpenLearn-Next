import type { StateCreator } from 'zustand/vanilla';
import type { AIProvider, PluginType, ProcessType } from '../../types/app';

export interface SystemDataSlice {
  aiProviders: AIProvider[];
  plugins: PluginType[];
  registeredCommands: any[];
  events: any[];
  approvals: any[];
  processes: ProcessType[];

  setAiProviders: (providers: AIProvider[]) => void;
  setPlugins: (plugins: PluginType[]) => void;
  setRegisteredCommands: (cmds: any[]) => void;
  setEvents: (events: any[]) => void;
  setApprovals: (approvals: any[]) => void;
  setProcesses: (processes: ProcessType[]) => void;
}

export const createSystemDataSlice: StateCreator<SystemDataSlice, [], [], SystemDataSlice> = (set) => ({
  aiProviders: [],
  plugins: [],
  registeredCommands: [],
  events: [],
  approvals: [],
  processes: [],

  setAiProviders: (aiProviders) => set({ aiProviders }),
  setPlugins: (plugins) => set({ plugins }),
  setRegisteredCommands: (registeredCommands) => set({ registeredCommands }),
  setEvents: (events) => set({ events }),
  setApprovals: (approvals) => set({ approvals }),
  setProcesses: (processes) => set({ processes }),
});
