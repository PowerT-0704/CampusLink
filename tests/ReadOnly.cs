using System;
using System.Linq;

namespace LanCleaner
{
    internal static class ReadOnly
    {
        [STAThread]
        static int Main()
        {
            var result=new Scanner(new Locations()).Scan();
            Console.WriteLine("READ ONLY | running={0} | groups={1}",result.Running,result.Found.Count());
            foreach(var g in result.Found)
            {
                Console.WriteLine("{0} {1} | {2} files | {3} bytes | {4} registry | {5} blocks",g.Edition.Label,
                    g.Version==""?"(residual)":"v"+g.Version,g.Files,g.Size,g.Registry.Count,g.Risks.Count);
                foreach(var i in g.Items) Console.WriteLine("  {0} {1} {2}", i.Title,i.Files,Format.Bytes(i.Size));
                foreach(var warning in g.Risks) Console.WriteLine("  "+warning);
            }
            foreach(var note in result.Warnings) Console.WriteLine(note);
            return result.HasRisk?2:0;
        }
    }
}
