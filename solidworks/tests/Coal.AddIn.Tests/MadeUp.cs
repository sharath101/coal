using System;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;

namespace Coal.AddIn.Tests
{
    /// <summary>How a call is answered: as it should be, with an error, or not at all. Then nothing is done, and what should have come back is nothing, no or 0.</summary>
    public enum Answer { Right, Error, Nothing }

    /// <summary>What answers nothing any more from some moment on, not even its name: a part or a drawing whose window was closed, a body once the part was changed.</summary>
    public interface IMayBeGone { bool IsGone { get; } }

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

        private static readonly AsyncLocal<Func<string, Answer>?> Oddly = new();
        /// <summary>
        /// Until it is disposed of, each call is answered so, by its name, such as `Feature.IsRolledBack` or `Sketch.get_RelationManager`.
        /// Only for the test that says it: others run at the same time.
        /// </summary>
        public static IDisposable Answers(Func<string, Answer> how)
        {
            Oddly.Value = how;
            return new AsBefore();
        }
        public static IDisposable Answers(string call, Answer how) => Answers(asked => asked == call ? how : Answer.Right);
        private sealed class AsBefore : IDisposable { public void Dispose() => Oddly.Value = null; }

        protected override object? Invoke(MethodInfo? method, object?[]? args)
        {
            string name = method!.Name;
            if (Real is IMayBeGone { IsGone: true }) throw new COMException("The object invoked has disconnected from its clients.", unchecked((int)0x80010108));
            switch (Oddly.Value?.Invoke($"{method.DeclaringType!.Name.TrimStart('I')}.{name}") ?? Answer.Right)
            {
                case Answer.Error: throw new COMException("The server threw an exception.", unchecked((int)0x80010105));
                case Answer.Nothing:
                    static object? Empty(Type type) => type.IsValueType && type != typeof(void) ? Activator.CreateInstance(type) : null;
                    foreach (var (given, i) in method.GetParameters().Select((p, i) => (p, i)))
                        if (given.IsOut) args![i] = Empty(given.ParameterType.GetElementType()!);
                    return Empty(method.ReturnType);
            }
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
