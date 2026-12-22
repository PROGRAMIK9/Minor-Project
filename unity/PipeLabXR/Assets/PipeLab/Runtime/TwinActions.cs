using System;
using System.Linq;
using System.Threading.Tasks;
using PipeLab.Core;
using UnityEngine;

namespace PipeLab.Runtime
{
    /// <summary>
    /// What a person can do from a headset or phone, the same on every device:
    /// point at a part to select it, tap a valve or tap to open or shut it, start
    /// or stop the solver, change the view, the source pressure and the fluid.
    /// Every change goes through the service, so web clients see it at once.
    /// </summary>
    public sealed class TwinActions : MonoBehaviour
    {
        public TwinBootstrap Twin;

        private static readonly ViewMode[] Cycle =
            { ViewMode.Material, ViewMode.Fluid, ViewMode.Pressure, ViewMode.Velocity, ViewMode.Flow, ViewMode.Headloss };

        private TwinClient Client => Twin != null ? Twin.Client : null;
        private TwinView View => Twin != null ? Twin.View : null;

        /// <summary>A pointer pressed on a part: valves and taps toggle, anything else is selected.</summary>
        public void Activate(PartView part)
        {
            if (part == null || Client == null) return;
            Select(part.Id);
            if (part.Data.Type == "valve" || part.Data.Type == "tap") ToggleValve(part.Id);
        }

        public void Select(string componentId)
        {
            if (Client == null) return;
            Client.Select(Client.Selected == componentId ? null : componentId);
            View?.Refresh();
        }

        public async void ToggleValve(string componentId)
        {
            var c = Client?.Mirror.Component(componentId);
            if (c == null) return;
            // As on the web: flip open/shut and keep the throttle setting.
            await Run(() => Client.SetValveAsync(componentId, !c.Open, c.Opening));
        }

        /// <summary>Throttle a valve: 0 is shut, 1 fully open.</summary>
        public async void SetOpening(string componentId, double opening)
        {
            if (Client?.Mirror.Component(componentId) == null) return;
            await Run(() => Client.SetValveAsync(componentId, opening > 1e-3, opening));
        }

        /// <summary>Move a part to a new place in project space, keeping its rotation.</summary>
        public async void Move(string componentId, Vec3 position)
        {
            var c = Client?.Mirror.Component(componentId);
            if (c == null) return;
            var rounded = new Vec3(Math.Round(position.X, 3), Math.Round(position.Y, 3), Math.Round(position.Z, 3));
            await Run(() => Client.MoveAsync(componentId, rounded, c.Rotation3()));
            View?.Refresh();
        }

        public async void ChangePressure(double deltaPsi)
        {
            if (Client == null) return;
            var psi = Math.Max(0, Math.Min(300, Client.Mirror.SourcePressure + deltaPsi));
            await Run(() => Client.SetSourcePressureAsync(psi));
        }

        /// <summary>Fill the network with another fluid (set on its source tank).</summary>
        public async void SetFluid(string fluid)
        {
            var tank = Client?.Mirror.Components.FirstOrDefault(c => c.Type == "tank");
            if (tank == null) return;
            await Run(() => Client.SetFluidAsync(tank.Id, fluid));
        }

        public void NextFluid()
        {
            var fluids = Client?.Catalog?.Fluids;
            if (fluids == null || fluids.Count == 0) return;
            var i = fluids.FindIndex(f => f.Name == Client.Mirror.FluidName);
            SetFluid(fluids[(i + 1) % fluids.Count].Name);
        }

        public async void ToggleRunning()
        {
            if (View == null || Client == null) return;
            View.Running = !View.Running;
            View.Refresh();
            if (View.Running) await Solve();
        }

        public void NextView()
        {
            if (View == null) return;
            var i = Array.IndexOf(Cycle, View.View);
            View.SetView(Cycle[(i + 1) % Cycle.Length]);
        }

        private async Task Solve()
        {
            try { await Client.SimulateAsync(); }
            catch (Exception ex) { Debug.LogWarning($"PipeLab: simulate failed: {ex.Message}"); }
        }

        /// <summary>Make a change; if the simulation is on, solve again so every client sees fresh results.</summary>
        private async Task Run(Func<Task> change)
        {
            try
            {
                await change();
                if (View != null && View.Running) await Solve();
            }
            catch (Exception ex)
            {
                Debug.LogWarning($"PipeLab: {ex.Message}");
            }
        }
    }
}
