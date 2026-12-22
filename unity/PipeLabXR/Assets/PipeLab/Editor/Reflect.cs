using System;
using System.Linq;
using System.Reflection;
using UnityEngine;

namespace PipeLab.EditorTools
{
    /// <summary>
    /// Optional SDKs (AR Foundation, Mixed Reality OpenXR, XRI, XREAL) are reached by
    /// name, so these editor tools compile whichever of them are installed.
    /// </summary>
    internal static class Reflect
    {
        public static Type Find(string fullName) =>
            AppDomain.CurrentDomain.GetAssemblies()
                .Select(a => a.GetType(fullName, false))
                .FirstOrDefault(t => t != null);

        public static Component Add(GameObject go, string fullName)
        {
            var type = Find(fullName);
            if (type == null)
            {
                Debug.LogWarning($"PipeLab: {fullName} is not installed; {go.name} was set up without it. See unity/PipeLabXR/README.md.");
                return null;
            }
            return go.GetComponent(type) ?? go.AddComponent(type);
        }

        public static void Set(object target, string member, object value)
        {
            if (target == null) return;
            const BindingFlags flags = BindingFlags.Public | BindingFlags.Instance;
            var type = target.GetType();
            var field = type.GetField(member, flags);
            if (field != null) { field.SetValue(target, value); return; }
            var property = type.GetProperty(member, flags);
            if (property != null && property.CanWrite) { property.SetValue(target, value); return; }
            Debug.LogWarning($"PipeLab: {type.Name}.{member} not found; set it by hand.");
        }

        public static object CallStatic(string typeName, string method, params object[] args)
        {
            var type = Find(typeName);
            var m = type?.GetMethods(BindingFlags.Public | BindingFlags.Static)
                .FirstOrDefault(x => x.Name == method && x.GetParameters().Length == args.Length);
            if (m == null) throw new MissingMethodException(typeName, method);
            return m.Invoke(null, args);
        }
    }
}
