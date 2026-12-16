using System.Reflection;
#if GLASS
[assembly: AssemblyProduct("岚连 · CDUTYB 专版（液态玻璃版）")]
[assembly: AssemblyVersion("1.5.4.0")]
#elif SPECIAL
[assembly: AssemblyProduct("岚连 · CDUTYB 专版")]
[assembly: AssemblyVersion("1.3.0.0")]
#elif CLASSIC
[assembly: AssemblyProduct("Campus Link")]
[assembly: AssemblyVersion("1.1.1.0")]
#elif OBSERVER
[assembly: AssemblyProduct("Synthetic observer")]
[assembly: AssemblyVersion("1.0.0.0")]
#else
[assembly: AssemblyProduct("微连 We1Link")]
[assembly: AssemblyVersion("1.2.0.0")]
#endif
class Fixture { static void Main() {} }
