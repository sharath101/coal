using System;
using System.Linq;
using System.Reflection;

namespace Coal.AddIn.Tests
{
    /// <summary>
    /// Stands in for one of SolidWorks' own objects. What it is asked goes to a method or a property
    /// of the same name on `Real`, which is ordinary code; anything `Real` hasn't got is a call the
    /// add-in should not have made, or one the test must learn.
    /// </summary>
    public class MadeUp : DispatchProxy
    {
        public object Real = null!;

        public static T Of<T>(object real) where T : class
        {
            var proxy = Create<T, MadeUp>();
            ((MadeUp)(object)proxy).Real = real;
            return proxy;
        }

        /// <summary>What stands behind an object the add-in handed back.</summary>
        public static T Behind<T>(object? proxy) where T : class => (T)((MadeUp)proxy!).Real;

        protected override object? Invoke(MethodInfo? method, object?[]? args)
        {
            string name = method!.Name;
            const BindingFlags Any = BindingFlags.Public | BindingFlags.Instance;
            var type = Real.GetType();
            try
            {
                // Every object has a GetType of its own, and so do some of SolidWorks'.
                if (name == "GetType") return type.GetMethod("Kind", Any)!.Invoke(Real, args);
                if (method.IsSpecialName && args!.Length == (name.StartsWith("set_") ? 1 : 0))
                {
                    string property = name.Substring(4);
                    if (type.GetProperty(property, Any) is PropertyInfo p)
                    {
                        if (name.StartsWith("get_")) return p.GetValue(Real);
                        p.SetValue(Real, args[0]);
                        return null;
                    }
                }
                var own = type.GetMethods(Any).FirstOrDefault(m => m.Name == name && m.GetParameters().Length == args!.Length)
                    ?? throw new NotSupportedException($"{method.DeclaringType!.Name}.{name} with {args!.Length} values is not made up.");
                return own.Invoke(Real, args);
            }
            catch (TargetInvocationException e)
            {
                throw e.InnerException!;
            }
        }
    }
}
